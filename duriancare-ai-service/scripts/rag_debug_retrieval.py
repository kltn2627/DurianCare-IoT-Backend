"""Print what the RAG retrieves for a few questions (debug aid, no LLM call).

Run inside the AI container:  python scripts/rag_debug_retrieval.py "câu hỏi 1" "câu hỏi 2"
"""
import logging
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.config import settings as app_settings  # noqa: E402
from app.services.rag_service import RagService  # noqa: E402

logging.basicConfig(level=logging.WARNING)


def main() -> None:
    service = RagService(app_settings)
    service.initialize()
    print(f"chunks={len(service._chunks)} sources={sorted({os.path.basename(c.source) for c in service._chunks})}")
    for question in sys.argv[1:]:
        codes = service._resolve_disease_codes(question, None, [])
        hits = service._retrieve_chunks(question, codes)
        print(f"\nQ: {question}\n  codes={codes}")
        for hit in hits:
            print(f"  {hit.score:6.2f} {os.path.basename(hit.chunk.source):28} {hit.chunk.section[:40]!r}")


if __name__ == "__main__":
    main()
