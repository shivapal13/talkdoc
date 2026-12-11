import re
import uuid

_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+")


def estimate_tokens(text: str) -> int:
    if not text:
        return 0
    return max(1, int(len(text.split()) * 1.3))


def _split_long_text(text: str, max_tokens: int) -> list[str]:
    if estimate_tokens(text) <= max_tokens:
        return [text]

    pieces: list[str] = []
    sentences = [s.strip() for s in _SENTENCE_SPLIT_RE.split(text.strip()) if s.strip()]
    for sentence in sentences:
        if estimate_tokens(sentence) <= max_tokens:
            pieces.append(sentence)
            continue

        current: list[str] = []
        for word in sentence.split():
            current.append(word)
            if len(current) > 1 and estimate_tokens(" ".join(current)) > max_tokens:
                current.pop()
                pieces.append(" ".join(current))
                current = [word]
        if current:
            pieces.append(" ".join(current))

    return pieces


def _text_to_blocks(text: str, page_number: int, max_tokens: int, first_sep: str = "\n\n") -> list[dict]:
    blocks: list[dict] = []
    first = True
    for piece in _split_long_text(text, max_tokens):
        blocks.append(
            {
                "text": piece,
                "page": page_number,
                "tokens": estimate_tokens(piece),
                "sep": first_sep if first else " ",
            }
        )
        first = False
    return blocks


def _build_windows(blocks: list[dict], chunk_size: int, overlap: int) -> list[list[dict]]:
    if not blocks:
        return []

    windows: list[list[dict]] = []
    n = len(blocks)
    start = 0

    while start < n:
        end = start
        total = 0
        while end < n and (end == start or total + blocks[end]["tokens"] <= chunk_size):
            total += blocks[end]["tokens"]
            end += 1

        windows.append(blocks[start:end])
        if end >= n:
            break

        next_start = end
        used_overlap = 0
        idx = end - 1
        while idx > start and used_overlap + blocks[idx]["tokens"] <= overlap:
            used_overlap += blocks[idx]["tokens"]
            next_start = idx
            idx -= 1

        while next_start < end and used_overlap + blocks[end]["tokens"] > chunk_size:
            used_overlap -= blocks[next_start]["tokens"]
            next_start += 1
        start = next_start

    return windows


def _join_window(window: list[dict]) -> tuple[str, list[int]]:
    text = window[0]["text"] + "".join(b["sep"] + b["text"] for b in window[1:])
    pages = sorted({b["page"] for b in window})
    return text, pages


def chunk_document_hierarchical(
    doc: dict,
    parent_chunk_size: int = 1000,
    parent_chunk_overlap: int = 150,
    child_chunk_size: int = 250,
    child_chunk_overlap: int = 40,
) -> dict:
    if parent_chunk_size <= 0 or child_chunk_size <= 0:
        raise ValueError("Chunk sizes must be > 0.")
    if parent_chunk_overlap < 0 or child_chunk_overlap < 0:
        raise ValueError("Chunk overlap must be >= 0.")
    if parent_chunk_overlap >= parent_chunk_size or child_chunk_overlap >= child_chunk_size:
        raise ValueError("Chunk overlap must be strictly less than chunk size.")

    page_blocks: list[dict] = []
    for page in doc["pages"]:
        paragraphs = [p.strip() for p in page["text"].split("\n\n") if p.strip()]
        for paragraph in paragraphs:
            page_blocks.extend(_text_to_blocks(paragraph, page["page_number"], parent_chunk_size))

    parents: list[dict] = []
    children: list[dict] = []
    global_index = 0

    for p_window in _build_windows(page_blocks, parent_chunk_size, parent_chunk_overlap):
        p_id = uuid.uuid4()
        p_text, p_pages = _join_window(p_window)
        p_tokens = estimate_tokens(p_text)
        parent = {
            "id": p_id,
            "chunk_index": global_index,
            "content": p_text,
            "page_number": p_pages[0],
            "page_end": p_pages[-1],
            "token_count": p_tokens,
            "metadata": {"pages_spanned": p_pages, "is_parent": True},
        }
        parents.append(parent)
        global_index += 1

        if p_tokens <= child_chunk_size:
            children.append(
                {
                    "id": uuid.uuid4(),
                    "parent_id": p_id,
                    "chunk_index": global_index,
                    "content": p_text,
                    "page_number": p_pages[0],
                    "page_end": p_pages[-1],
                    "token_count": p_tokens,
                    "metadata": {
                        "pages_spanned": p_pages,
                        "is_parent": False,
                        "parent_id": str(p_id),
                    },
                }
            )
            global_index += 1
            continue

        child_blocks: list[dict] = []
        for b in p_window:
            if b["tokens"] <= child_chunk_size:
                child_blocks.append(b)
            else:
                child_blocks.extend(_text_to_blocks(b["text"], b["page"], child_chunk_size, first_sep=b["sep"]))

        for c_window in _build_windows(child_blocks, child_chunk_size, child_chunk_overlap):
            c_text, c_pages = _join_window(c_window)
            children.append(
                {
                    "id": uuid.uuid4(),
                    "parent_id": p_id,
                    "chunk_index": global_index,
                    "content": c_text,
                    "page_number": c_pages[0],
                    "page_end": c_pages[-1],
                    "token_count": estimate_tokens(c_text),
                    "metadata": {
                        "pages_spanned": c_pages,
                        "is_parent": False,
                        "parent_id": str(p_id),
                    },
                }
            )
            global_index += 1

    return {"parents": parents, "children": children}
