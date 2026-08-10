"""Student-contributed course material index from the public Box folder.

Box shared folders render via JavaScript, but Box exposes them through its
API when you pass the share link as a header. That is a supported, public
path, not a workaround.

Important scope note: this indexes *what exists* (folder and file names, sizes,
dates) so Nahj can link students to material. It does not mirror the files.
The material is student-made, often several semesters stale, and belongs to
whoever wrote it. We point at it and label it clearly rather than hosting it.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from typing import Any

from nahj.ingest.base import Snapshot, Source

log = logging.getLogger(__name__)

BOX_API = "https://api.box.com/2.0"
MAX_DEPTH = 3
MAX_ITEMS = 2000


class BoxMaterials(Source):
    source = "box"
    label = "Box shared course materials"

    def fetch(self) -> Iterator[Snapshot]:
        share_link = self.cfg.box_shared_link
        headers = {
            "BoxApi": f"shared_link={share_link}",
            "Accept": "application/json",
        }

        try:
            root = self.client.get(
                f"{BOX_API}/shared_items", headers=headers, timeout=self.cfg.request_timeout_seconds
            )
            root.raise_for_status()
            root_item = root.json()
        except Exception as exc:
            log.error("[box] could not resolve shared link: %s", exc)
            return

        folder_id = root_item.get("id")
        if root_item.get("type") != "folder" or not folder_id:
            log.error("[box] shared link is not a folder")
            return

        yield Snapshot(
            key="box:root",
            url=share_link,
            payload={"id": folder_id, "name": root_item.get("name"), "raw": root_item},
        )

        walker = self._walk(folder_id, headers, depth=0, path=root_item.get("name", ""))
        for count, entry in enumerate(walker, start=1):
            if count > MAX_ITEMS:
                log.warning("[box] item budget reached, stopping")
                break
            yield entry

    def _walk(
        self, folder_id: str, headers: dict[str, str], depth: int, path: str
    ) -> Iterator[Snapshot]:
        if depth > MAX_DEPTH:
            return

        offset = 0
        while True:
            self._throttle()
            try:
                resp = self.client.get(
                    f"{BOX_API}/folders/{folder_id}/items",
                    headers=headers,
                    params={"limit": 200, "offset": offset, "fields": "id,type,name,size,modified_at"},
                    timeout=self.cfg.request_timeout_seconds,
                )
                resp.raise_for_status()
                data: dict[str, Any] = resp.json()
            except Exception as exc:
                log.warning("[box] folder %s failed: %s", folder_id, exc)
                return

            entries = data.get("entries", [])
            if not entries:
                return

            for item in entries:
                item_path = f"{path}/{item.get('name')}"
                yield Snapshot(
                    key=f"box:{item.get('type')}:{item.get('id')}",
                    payload={
                        "id": item.get("id"),
                        "type": item.get("type"),
                        "name": item.get("name"),
                        "path": item_path,
                        "size": item.get("size"),
                        "modified_at": item.get("modified_at"),
                        "depth": depth,
                    },
                )
                if item.get("type") == "folder":
                    yield from self._walk(item["id"], headers, depth + 1, item_path)

            offset += len(entries)
            if offset >= data.get("total_count", 0):
                return
