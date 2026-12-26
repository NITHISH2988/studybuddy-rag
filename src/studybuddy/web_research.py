"""Fetch reference passages from the English Wikipedia API."""

import re
from urllib.parse import quote

import httpx

API_URL = "https://en.wikipedia.org/w/api.php"


class WikipediaSearch:
    def __init__(self, transport: httpx.BaseTransport | None = None):
        self.transport = transport

    def search(self, question: str, limit: int = 5) -> list[dict]:
        # The destination is fixed. User input is passed only as a search parameter.
        headers = {
            "User-Agent": "StudyBuddyRAG/0.3 (https://github.com/NITHISH2988/studybuddy-rag)"
        }
        with httpx.Client(
            timeout=12, transport=self.transport, headers=headers
        ) as client:
            response = client.get(
                API_URL,
                params={
                    "action": "query",
                    "format": "json",
                    "formatversion": 2,
                    "generator": "search",
                    "gsrsearch": question,
                    "gsrnamespace": 0,
                    "gsrlimit": min(limit, 8),
                    "prop": "extracts|info",
                    "exintro": 1,
                    "explaintext": 1,
                    "exchars": 1200,
                    "inprop": "url",
                },
            )
            response.raise_for_status()
            payload = response.json()
            if "error" in payload:
                raise ValueError("Wikipedia could not complete the search")
        pages = payload.get("query", {}).get("pages", [])
        results = []
        for page in sorted(pages, key=lambda p: p.get("index", 999)):
            title = page.get("title", "")
            excerpt = re.sub(r"\s+", " ", page.get("extract", "")).strip()
            if not title or not excerpt:
                continue
            results.append(
                {
                    "title": title,
                    "excerpt": excerpt[:1200],
                    "kind": "web",
                    "source_key": "wiki:" + str(page.get("pageid", title)),
                    "url": "https://en.wikipedia.org/wiki/"
                    + quote(title.replace(" ", "_"), safe=""),
                }
            )
        return results
