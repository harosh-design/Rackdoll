# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = ["numpy", "scipy", "soundfile", "torch", "torchaudio", "demucs"]
# ///
"""Turn the short loops in music/ into two-minute tracks in public/audio/music/.

    uv run scripts/extend-music.py [seed ...]

Each loop is split into drums, bass and the rest, cut on its own bar lines and laid out
like a DJ edit: a filtered intro, a long body, a breakdown, the body again, and an outro
that rings out in echoes. The echoes last TAIL seconds. src/audio/music.ts starts the next
track as they begin, so two tempos never play against each other.

Needs uv and ffmpeg. Stems are cached in the ignored output/music-stems/.
"""
import re
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal

ROOT = Path(__file__).resolve().parent.parent
SOURCE, STEMS, OUT = ROOT / 'music', ROOT / 'output/music-stems', ROOT / 'public/audio/music'
SR = 44100
TAIL = 4.5            # seconds of echoes after the last bar; OVERLAP in src/audio/music.ts
LOUDNESS, PEAK = -16.0, -1.5   # LUFS, dBTP
INTRO, REST, OUTRO, BLOCK = 4, 8, 4, 4   # bars


@dataclass(frozen=True)
class Track:
    """Source positions are bars; every block is four bars long."""
    seed: str
    bpm: int
    body: int                # bars in each of the two long sections
    main: tuple[int, ...]    # blocks the body cycles through
    intro: int = 0
    rest: int = 0            # the block heard in the breakdown
    start: float = 0.0       # seconds before the first downbeat


TRACKS = [
    Track('55616', 130, 24, (4, 4, 8, 8)),
    Track('61638', 150, 28, (0, 4, 8, 12, 16, 20), rest=4),
    Track('72571', 120, 20, (4, 8), start=0.05),
    Track('81939', 135, 24, (4, 8)),
    Track('8226', 165, 32, (4, 8, 12), intro=4, rest=16),
    Track('90021', 135, 24, (4, 8)),
    Track('90470', 135, 24, (4, 8)),
    Track('93460', 135, 24, (4, 8), intro=4),
]


# ---------------------------------------------------------------------------
# Stems
# ---------------------------------------------------------------------------

def separate(tracks: list[Track]) -> None:
    missing = [t for t in tracks if not (STEMS / f'{t.seed}.npy').exists()]
    if not missing:
        return
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model
    STEMS.mkdir(parents=True, exist_ok=True)
    model = get_model('htdemucs').eval()
    device = 'mps' if torch.backends.mps.is_available() else 'cpu'
    for track in missing:
        path = next(p for p in SOURCE.glob('*.wav') if re.search(rf'\b{track.seed}\.wav$', p.name))
        audio, rate = sf.read(path, dtype='float32')
        assert rate == SR, f'{path.name} is {rate} Hz, expected {SR}'
        mix = torch.from_numpy(audio.T)
        mean, std = mix.mean(), mix.std()
        with torch.no_grad():
            parts = apply_model(model, ((mix - mean) / std)[None], device=device, shifts=2)[0].cpu() * std + mean
        by_name = dict(zip(model.sources, parts.numpy()))
        drums, bass = by_name['drums'], by_name['bass']
        # Whatever is left over belongs to the pads, so the three always add up to the original.
        np.save(STEMS / f'{track.seed}.npy', np.stack([drums, bass, audio.T - drums - bass]))
        print(f'{track.seed}: separated', flush=True)


# ---------------------------------------------------------------------------
# Tools
# ---------------------------------------------------------------------------

def cut_offset(mix: np.ndarray, track: Track, bar: float) -> int:
    """The quietest spot just before the bar lines, so a cut never lands inside a hit."""
    power = np.convolve((mix ** 2).mean(0), np.ones(441) / 441, 'same')
    lines = [int((track.start + block * bar) * SR) for block in {*track.main, track.intro, track.rest} if block]
    offsets = range(-int(0.04 * SR), 1, 22)
    return min(offsets, key=lambda o: sum(np.log(power[line + o] + 1e-9) for line in lines))


def lay(stems: np.ndarray, blocks: list[int], track: Track, bar: float) -> np.ndarray:
    """Join blocks with 10 ms linear crossfades; neighbours in the source join exactly."""
    offset, fade = cut_offset(stems.sum(0), track, bar), int(0.01 * SR)
    ramp, lead = np.linspace(0, 1, fade, endpoint=False), fade - offset
    # Nothing comes before the first bar of a source, so that one is cut right on the line.
    cuts = [round(i * BLOCK * bar * SR) + (offset if block else 0) for i, block in enumerate(blocks)]
    cuts.append(round(len(blocks) * BLOCK * bar * SR))
    out = np.zeros((*stems.shape[:2], cuts[-1] + lead))
    padded = np.pad(stems, ((0, 0), (0, 0), (lead, lead)))
    for i, block in enumerate(blocks):
        shift = round((track.start + block * bar) * SR) - round(i * BLOCK * bar * SR)
        begin, end = cuts[i] - fade + lead, cuts[i + 1] + lead
        piece = padded[:, :, begin + shift:end + shift].copy()
        piece[:, :, :fade] *= ramp
        piece[:, :, (end - begin) - fade:] *= (1 - ramp)[:piece.shape[2] - (end - begin) + fade]
        out[:, :, begin:begin + piece.shape[2]] += piece
    return out[:, :, lead:]


def sweep(audio: np.ndarray, kind: str, points: list[tuple[float, float]], bar: float) -> np.ndarray:
    """A low- or highpass whose cutoff follows (bar, Hz) points on a logarithmic scale."""
    f, t, spectrum = signal.stft(audio, SR, nperseg=2048, noverlap=1536)
    bars, cutoffs = zip(*points)
    cutoff = np.exp(np.interp(t / bar, bars, np.log(cutoffs)))
    ratio = f[:, None] / cutoff if kind == 'low' else cutoff / np.maximum(f, 1)[:, None]
    return signal.istft(spectrum / np.sqrt(1 + ratio ** 6), SR, nperseg=2048, noverlap=1536)[1][:, :audio.shape[1]]


def curve(points: list[tuple[float, float]], length: int, bar: float) -> np.ndarray:
    bars, values = zip(*points)
    return np.interp(np.arange(length) / SR / bar, bars, values)


def echoes(audio: np.ndarray, step: float, count: int = 14) -> np.ndarray:
    """Repeats that swap sides and lose both ends of the spectrum as they fade."""
    out, repeat = np.zeros_like(audio), audio
    sos = signal.butter(1, [180, 3800], 'bandpass', fs=SR, output='sos')
    for i in range(1, count + 1):
        repeat = 0.72 * signal.sosfilt(sos, repeat)[::-1]
        at = round(i * step * SR)
        if at < audio.shape[1]:
            out[:, at:] += repeat[:, :audio.shape[1] - at]
    return out


# ---------------------------------------------------------------------------
# Arrangement
# ---------------------------------------------------------------------------

def arrange(track: Track) -> tuple[np.ndarray, dict[str, float]]:
    bar = 240 / track.bpm
    a, rest = INTRO, INTRO + track.body
    b, outro = rest + REST, rest + REST + track.body
    end = outro + OUTRO
    count = track.body // BLOCK
    body = [track.main[i % len(track.main)] for i in range(2 * count + 2)]
    blocks = [track.intro, *body[:count], track.rest, body[count - 1], *body[count:2 * count], body[2 * count]]
    laid = lay(np.load(STEMS / f'{track.seed}.npy').astype(np.float64), blocks, track, bar)
    total = int(end * bar * SR) + int(TAIL * SR)
    laid = np.pad(laid, ((0, 0), (0, 0), (0, max(0, total - laid.shape[2]))))[:, :, :total]
    laid[:, :, int(end * bar * SR):] = 0
    drums, bass, pads = laid
    step = 0.004 / bar

    # The bass waits for the first drop, creeps back in the climb to the second and leaves before the outro.
    bass_level = [(0, 0), (a - step, 0), (a, 1), (rest + 4 - step, 1), (rest + 4, 0.25), (b - 0.5, 0.7), (b - 0.5 + step, 0), (b - step, 0), (b, 1), (outro - step, 1), (outro, 0)]
    thin = [(0, 20)]
    for start in (a, b):
        # A short breath every eight bars keeps the loop from feeling like one.
        for i, line in enumerate(range(start + 8, start + track.body, 8)):
            breath = 0.5 if i % 2 else 0.25
            at = next(k for k, (p, _) in enumerate(bass_level) if p > line)
            bass_level[at:at] = [(line - breath - step, 1), (line - breath, 0), (line - step, 0), (line, 1)]
            if breath == 0.25:
                thin += [(line - breath - 0.01, 20), (line - breath, 900), (line - 0.01, 900), (line, 20)]
        if start == a:
            thin += [(rest + 4 - 0.01, 20), (rest + 4, 420), (b - 0.5, 60), (b - 0.49, 420), (b - 0.02, 420), (b, 20)]
    n = drums.shape[1]
    drums = sweep(drums, 'high', thin, bar)
    dry = drums + bass * curve(bass_level, n, bar) + pads

    # Muffled at both ends, and under water for the first half of the breakdown.
    tone = [(0, 260), (INTRO - 1, 2600), (a - 0.02, 9000), (a, 40000), (rest - 0.02, 40000), (rest + 0.1, 420), (rest + 3, 700),
            (rest + 4, 6000), (rest + 5, 40000), (outro, 40000), (end - 1, 1500), (end, 700)]
    dry = sweep(dry, 'low', tone, bar)
    dry *= curve([(0, 0), (0.5, 0.7), (a, 1), (outro, 1), (end - 0.02, 0.7), (end, 0)], n, bar)
    thrown = echoes(dry * curve([(0, 0), (end - 0.5, 0), (end - 0.48, 1), (end, 1)], n, bar), 3 * bar / 16)
    out = dry + 1.5 * thrown
    out *= curve([(0, 1), (end + (TAIL - 1.5) / bar, 1), (end + TAIL / bar, 0)], n, bar)
    marks = {'drop': a * bar, 'breakdown': rest * bar, 'second drop': b * bar, 'outro': outro * bar, 'echoes': end * bar}
    return out, marks


def loudness(path: Path) -> tuple[float, float]:
    report = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', path, '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'],
                            capture_output=True, text=True, check=True).stderr
    summary = report[report.rindex('Summary:'):]
    return float(re.search(r'I:\s+(-?[\d.]+) LUFS', summary)[1]), float(re.search(r'Peak:\s+(-?[\d.]+) dBFS', summary)[1])


def render(track: Track) -> str:
    audio, marks = arrange(track)
    master, target = STEMS / f'{track.seed}-extended.wav', OUT / f'jungle-{track.seed}.mp3'
    sf.write(master, audio.T, SR, subtype='FLOAT')
    gain = LOUDNESS - loudness(master)[0]
    # Limit at four times the rate, so peaks between samples are caught as well.
    chain = f'volume={gain:.2f}dB,aresample={4 * SR},alimiter=limit={PEAK - 0.5:.2f}dB:attack=4:release=60:level=false,aresample={SR}'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', master, '-af', chain, '-c:a', 'libmp3lame', '-q:a', '4', '-map_metadata', '-1', target], check=True)
    master.unlink()
    level, peak = loudness(target)
    times = ', '.join(f'{name} {at:.1f}' for name, at in marks.items())
    return f'{target.name}: {audio.shape[1] / SR:.1f} s, {level} LUFS, peak {peak} dB, {target.stat().st_size / 1e6:.2f} MB ({times})'


if __name__ == '__main__':
    chosen = [t for t in TRACKS if not sys.argv[1:] or t.seed in sys.argv[1:]]
    separate(chosen)
    OUT.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor(4) as pool:
        for line in pool.map(render, chosen):
            print(line, flush=True)
