import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import wave


DIGITS = "영일이삼사오육칠팔구"
UNITS = ("천", "백", "십", "")


def korean_number(number):
    if number == 0:
        return DIGITS[0]
    parts = []
    for digit, unit in zip(f"{number:04d}", UNITS):
        value = int(digit)
        if value:
            parts.append(("" if value == 1 and unit else DIGITS[value]) + unit)
    return "".join(parts)


def paragraphs(text):
    text = text.removeprefix("\ufeff").strip()
    fence = re.fullmatch(r"(?s)(`{3,}|~{3,})(?:markdown|md|text)?[^\S\n]*\n(.*?)\n\1", text)
    if fence:
        text = fence[2]
    rows = []
    for row in text.splitlines():
        row = re.sub(r"^\s{0,3}\\?#{1,6}\s+", "", row)
        row = re.sub(r"^\s{0,3}>\s?", "", row)
        row = re.sub(r"^\s{0,3}[-+*]\s+", "", row)
        row = re.sub(r"!?\[([^\]]*)\]\([^\n)]*\)", r"\1", row)
        row = re.sub(r"(\*\*|__|`)(.+?)\1", r"\2", row)
        rows.append(row.rstrip("\\").strip())
    sections = re.split(r"\n\s*\n", "\n".join(rows))
    return [result for section in sections if (result := " ".join(section.split()))]


def spoken_parts(paragraph):
    paragraph = paragraph.translate(str.maketrans("", "", "『』「」〈〉《》‘’“”"))
    if not any(char.isalnum() for char in paragraph):
        return
    paragraph = re.sub(r"\s+[—–]\s+", ". ", paragraph)
    paragraph = re.sub(
        r"(?<![0-9])([0-9]{1,4})\s*(?=(?:년|월|일|장|쪽|절|회|분|초|편))",
        lambda match: korean_number(int(match[1])) + " ",
        paragraph,
    )
    if paragraph[-1] not in ".?!":
        paragraph += "."
    for sentence in re.split(r"(?<=[.!?])\s+", paragraph):
        if len(sentence) <= 250:
            yield sentence
            continue
        start = 0
        while start < len(sentence):
            end = min(start + 250, len(sentence))
            if end < len(sentence):
                last_space = sentence.rfind(" ", start + 100, end)
                if last_space >= 0:
                    end = last_space
            yield sentence[start:end].strip()
            start = end


def synthesize(sections, model, config_path, speed, output):
    try:
        import onnxruntime
        from piper import PiperVoice, SynthesisConfig
    except ImportError as error:
        raise RuntimeError("Piper 설치가 필요합니다. README의 낭독 준비 방법을 따르세요.") from error
    onnxruntime.disable_telemetry_events()
    voice = PiperVoice.load(model, config_path=config_path)
    settings = SynthesisConfig(length_scale=1 / speed, normalize_audio=False)
    rate = voice.config.sample_rate

    def pause(seconds):
        return b"\0" * (round(rate * seconds) * 2)

    with wave.open(str(output), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        wav.writeframesraw(pause(0.2))
        for section in sections:
            for piece in spoken_parts(section):
                size = 0
                for chunk in voice.synthesize(piece, syn_config=settings):
                    samples = chunk.audio_int16_bytes
                    wav.writeframesraw(samples)
                    size += len(samples)
                if size < rate // 10:
                    raise RuntimeError("음성이 생성되지 않은 문장이 있습니다.")
                wav.writeframesraw(pause(0.19))
            wav.writeframesraw(pause(0.54))


def synthesize_mac(sections, voice, speed, output):
    if sys.platform != "darwin":
        raise RuntimeError("macOS에서만 시스템 음성을 사용할 수 있습니다.")
    catalog = subprocess.run(["/usr/bin/say", "-v", "?"], check=True, capture_output=True, text=True)
    if not any(re.match(rf"^{re.escape(voice)}\s+ko_KR\s", row) for row in catalog.stdout.splitlines()):
        raise ValueError("설치된 macOS 한국어 음성의 이름을 --mac-voice에 지정해 주세요.")

    text = output.with_suffix(".txt")
    text.write_text("\n\n".join(" ".join(spoken_parts(section)) for section in sections), encoding="utf-8")
    subprocess.run([
        "/usr/bin/say", "-v", voice, "-r", str(round(180 * speed)), "-f", str(text), "-o", str(output),
    ], check=True)


def main():
    parser = argparse.ArgumentParser(description="한국어 Markdown 또는 텍스트를 로컬에서 MP3로 낭독합니다.")
    parser.add_argument("review", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--model", type=Path, default=os.environ.get("BOOKTALK_PIPER_MODEL"))
    parser.add_argument("--config", type=Path)
    parser.add_argument("--mac-voice", help="Piper 대신 설치된 macOS 한국어 음성 사용")
    parser.add_argument("--speed", type=float, default=0.96)
    args = parser.parse_args()

    try:
        if not args.mac_voice:
            if not args.model or not args.model.is_file():
                raise ValueError("--model 또는 BOOKTALK_PIPER_MODEL로 한국어 Piper 모델을 지정해 주세요.")
            config = args.config or Path(str(args.model) + ".json")
            if not config.is_file():
                raise ValueError("모델의 설정 JSON을 같은 폴더에 두거나 --config로 지정해 주세요.")
        if not 0.65 <= args.speed <= 1.35:
            raise ValueError("--speed는 0.65~1.35 사이로 지정해 주세요.")
        if args.out.suffix.lower() != ".mp3":
            raise ValueError("출력 파일 확장자를 .mp3로 지정해 주세요.")
        if args.out.exists():
            raise FileExistsError("같은 이름의 MP3가 이미 있습니다.")
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            raise RuntimeError("MP3를 생성하려면 FFmpeg가 필요합니다.")
        sections = paragraphs(args.review.read_text(encoding="utf-8"))
        if not any(re.search(r"[가-힣]", section) for section in sections):
            raise ValueError("한국어 본문을 찾을 수 없습니다.")

        args.out.parent.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(prefix=".booktalk-narration-", dir=args.out.parent) as directory:
            mp3 = Path(directory) / "narration.mp3"
            if args.mac_voice:
                recording = Path(directory) / "narration.aiff"
                synthesize_mac(sections, args.mac_voice, args.speed, recording)
            else:
                recording = Path(directory) / "narration.wav"
                synthesize(sections, args.model, config, args.speed, recording)
            subprocess.run([
                ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-i", str(recording),
                "-af", "loudnorm=I=-17:LRA=7:TP=-1.5", "-ar", "22050", "-c:a", "libmp3lame", "-b:a", "64k",
                "-metadata", "title=" + sections[0][:180], str(mp3),
            ], check=True)
            if mp3.stat().st_size < 1024:
                raise RuntimeError("재생할 수 있는 음성이 생성되지 않았습니다.")
            os.link(mp3, args.out)
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"낭독 파일을 만들지 못했습니다. {error}\n")
    print(args.out.resolve())


if __name__ == "__main__":
    main()
