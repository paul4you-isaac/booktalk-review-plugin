import argparse
import json
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
from posixpath import normpath
from unicodedata import normalize
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile


def nfc(text):
    return normalize("NFC", text)


def resolve(base, href):
    url = urlsplit(href)
    if url.scheme or url.netloc:
        return None
    return normpath(str(PurePosixPath(base).parent / unquote(url.path)))


class Book:
    def __init__(self, archive):
        self.archive = archive
        self.entries = {}
        for item in archive.infolist():
            names = [item.filename]
            if not item.flag_bits & 0x800:
                try:
                    raw = item.filename.encode("cp437")
                except UnicodeEncodeError:
                    raw = None
                if raw:
                    for encoding in ("utf-8", "cp949"):
                        try:
                            names.append(raw.decode(encoding))
                        except UnicodeDecodeError:
                            continue
            for name in names:
                self.entries.setdefault(nfc(name), item)

        container = ElementTree.fromstring(self.read("META-INF/container.xml"))
        rootfile = container.find(".//{*}rootfile")
        if rootfile is None:
            raise ValueError("EPUB 패키지 경로를 찾을 수 없습니다.")
        self.package = rootfile.attrib["full-path"]
        self.root = ElementTree.fromstring(self.read(self.package))
        self.items = {item.attrib["id"]: item for item in self.root.findall(".//{*}manifest/{*}item")}
        spine = self.root.find(".//{*}spine")
        self.spine = [resolve(self.package, self.items[item.attrib["idref"]].attrib["href"])
                      for item in spine if item.attrib.get("idref") in self.items] if spine is not None else []

    def read(self, name, limit=4_000_000):
        if not name:
            raise ValueError("전자책 항목 경로가 올바르지 않습니다.")
        item = self.entries[nfc(name)]
        if item.file_size > limit:
            raise ValueError("전자책 항목 크기가 너무 큽니다.")
        return self.archive.read(item)

    def info(self):
        return {
            "title": self.root.findtext(".//{*}metadata/{*}title"),
            "authors": [el.text for el in self.root.findall(".//{*}metadata/{*}creator") if el.text],
            "publisher": self.root.findtext(".//{*}metadata/{*}publisher"),
            "identifiers": [el.text for el in self.root.findall(".//{*}metadata/{*}identifier") if el.text],
            "spine_items": len(self.spine),
        }

    def cover(self, output):
        old_id = next((item.get("content") for item in self.root.findall(".//{*}meta")
                       if item.get("name") == "cover"), None)
        types = {"image/jpeg": (".jpg", ".jpeg"), "image/png": (".png",), "image/webp": (".webp",)}
        for key, item in self.items.items():
            if "cover-image" not in item.get("properties", "").split() and key != old_id:
                continue
            media = item.get("media-type")
            if output.suffix.lower() not in types.get(media, ()):
                raise ValueError(f"표지 형식 {media}에 맞는 출력 확장자를 지정해 주세요.")
            content = self.read(resolve(self.package, item.attrib["href"]), limit=20_000_000)
            with output.open("xb") as target:
                target.write(content)
            return str(output)
        raise ValueError("전자책 패키지에서 표지를 찾을 수 없습니다.")

    def find(self, terms, limit):
        terms = [fold(q) for q in terms]
        terms = [q for q in terms if q]
        if not terms:
            raise ValueError("찾을 표현을 한 개 이상 입력해 주세요.")
        results = []
        chapter = ""
        for index, source in enumerate(self.spine, 1):
            if not source:
                continue
            parser = Text()
            parser.feed(self.read(source).decode("utf-8-sig", errors="replace"))
            paragraphs = parser.paragraphs()
            first = next((line for line in paragraphs[:4] if line.startswith(("들어가며", "나가며", "서문")) or is_chapter(line)), None)
            if parser.heading or first:
                chapter = (parser.heading or first)[:150]
            for line_no, line in enumerate(paragraphs, 1):
                value = fold(line)
                matched = [q for q in terms if q in value]
                if matched:
                    excerpt = window(line, matched[0])
                    results.append((len(matched), {"chapter": chapter, "spine": index,
                                                    "paragraph": line_no, "excerpt": excerpt}))
        results.sort(key=lambda pair: -pair[0])
        return [hit for _, hit in results[:limit]]


def is_chapter(line):
    prefix = line.split("장", 1)[0].removeprefix("제").strip()
    return "장" in line and prefix.isdigit() and len(line) < 150


def fold(text):
    return "".join(c.casefold() for c in normalize("NFKC", text) if c.isalnum())


def window(line, term):
    if len(line) <= 480:
        return line
    offsets = [index for index, char in enumerate(line) for _ in fold(char)]
    found = fold(line).find(term)
    center = offsets[min(found, len(offsets) - 1)] if offsets and found >= 0 else 0
    start = max(0, center - 155)
    end = min(len(line), start + 480)
    return ("…" if start else "") + line[start:end] + ("…" if end < len(line) else "")


class Text(HTMLParser):
    BLOCKS = {"p", "div", "br", "h1", "h2", "h3", "li", "blockquote", "section"}
    HIDDEN = {"head", "script", "style"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.chunks = []
        self.hidden = 0
        self.in_heading = False
        self.heading_chunks = []
        self.heading = ""

    def handle_starttag(self, tag, attrs):
        if tag in self.HIDDEN:
            self.hidden += 1
        if tag in self.BLOCKS:
            self.chunks.append("\n")
        if tag in {"h1", "h2"} and not self.heading:
            self.in_heading = True
            self.heading_chunks = []

    def handle_endtag(self, tag):
        if tag in self.HIDDEN:
            self.hidden = max(0, self.hidden - 1)
        if tag in self.BLOCKS:
            self.chunks.append("\n")
        if tag in {"h1", "h2"} and self.in_heading:
            self.heading = " ".join("".join(self.heading_chunks).split())
            self.in_heading = False

    def handle_data(self, data):
        if not self.hidden:
            self.chunks.append(data)
            if self.in_heading:
                self.heading_chunks.append(data)

    def paragraphs(self):
        return [" ".join(line.split()) for line in "".join(self.chunks).splitlines() if line.strip()]


def main():
    parser = argparse.ArgumentParser(description="EPUB에서 책 정보, 근거 구절과 표지를 확인합니다.")
    parser.add_argument("epub", type=Path)
    parser.add_argument("--find", action="append", default=[])
    parser.add_argument("--limit", type=int, choices=range(1, 31), default=8, metavar="1–30")
    parser.add_argument("--cover", type=Path)
    args = parser.parse_args()
    try:
        with ZipFile(args.epub) as archive:
            book = Book(archive)
            data = book.info()
            if args.find:
                data["matches"] = book.find(args.find, args.limit)
            if args.cover:
                data["cover"] = book.cover(args.cover)
    except (BadZipFile, ElementTree.ParseError, KeyError, OSError, ValueError, RuntimeError) as error:
        parser.exit(1, f"EPUB을 처리하지 못했습니다. {error}\n")
    print(json.dumps(data, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
