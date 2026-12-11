import re
from pathlib import Path
import pymupdf as fitz


class DocumentParsingError(Exception):
    pass


_MULTI_BLANK_LINES = re.compile(r"\n{3,}")


def clean_text(raw_text: str) -> str:
    if not raw_text:
        return ""
    text = raw_text.replace("\x00", "")
    lines = [line.strip() for line in text.splitlines()]
    return _MULTI_BLANK_LINES.sub("\n\n", "\n".join(lines)).strip()


def _build_document(filename: str, file_type: str, pages: list[dict], metadata: dict) -> dict:
    total_words = sum(len(p["text"].split()) for p in pages)
    return {
        "filename": filename,
        "file_type": file_type,
        "pages": pages,
        "total_pages": len(pages),
        "total_words": total_words,
        "metadata": metadata,
    }


def parse_pdf(file_path: Path) -> dict:
    try:
        doc = fitz.open(file_path)
    except Exception as e:
        raise DocumentParsingError(
            "Could not open PDF (the file may be corrupted)."
        ) from e

    with doc:
        if doc.needs_pass:
            raise DocumentParsingError("Password-protected PDFs are not supported.")

        pages = [
            {"page_number": i + 1, "text": clean_text(page.get_text("text", sort=True))}
            for i, page in enumerate(doc)
        ]

        pdf_meta = doc.metadata or {}
        metadata = {
            "title": pdf_meta.get("title") or file_path.stem,
            "author": pdf_meta.get("author"),
            "producer": pdf_meta.get("producer"),
            "format": pdf_meta.get("format"),
        }

    result = _build_document(file_path.name, "pdf", pages, metadata)
    if result["total_words"] == 0:
        raise DocumentParsingError(
            "No extractable text found (scanned PDF? OCR is not supported yet)."
        )
    return result


def parse_text_file(file_path: Path) -> dict:
    try:
        content = file_path.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError:
        content = file_path.read_text(encoding="latin-1")

    cleaned = clean_text(content)
    if not cleaned:
        raise DocumentParsingError("The file is empty.")

    return _build_document(
        file_path.name,
        file_path.suffix.lstrip(".").lower(),
        [{"page_number": 1, "text": cleaned}],
        {"title": file_path.stem},
    )


def parse_document(file_path: str | Path) -> dict:
    path = Path(file_path)
    if not path.exists():
        raise FileNotFoundError(f"File not found: {file_path}")

    suffix = path.suffix.lower()
    if suffix == ".pdf":
        return parse_pdf(path)
    if suffix in {".txt", ".md"}:
        return parse_text_file(path)
    raise DocumentParsingError(
        f"Unsupported file format: {suffix}. Supported: .pdf, .txt, .md"
    )
