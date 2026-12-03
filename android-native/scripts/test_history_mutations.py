#!/usr/bin/env python3
"""Offline safety checks; uses synthetic conversations only and never calls SYNORA APIs."""
from copy import deepcopy


def move_to_trash(chats, trash, chat_id):
    item = next((x for x in chats if x["id"] == chat_id), None)
    assert item is not None
    return [x for x in chats if x["id"] != chat_id], trash + [item]


def restore(chats, trash, chat_id):
    item = next(x for x in trash if x["id"] == chat_id)
    assert not any(x["id"] == chat_id for x in chats)
    return chats + [item], [x for x in trash if x["id"] != chat_id]


def permanent_delete(chats, trash, chat_id, confirmed):
    if not confirmed:
        return chats, trash
    return chats, [x for x in trash if x["id"] != chat_id]


def main():
    original = [{"id": "synthetic-1", "title": "گفتگوی آزمایشی"}]
    chats, trash = move_to_trash(deepcopy(original), [], "synthetic-1")
    assert chats == [] and len(trash) == 1
    chats, restored_trash = restore(chats, trash, "synthetic-1")
    assert chats == original and restored_trash == []
    chats, trash = move_to_trash(deepcopy(original), [], "synthetic-1")
    unchanged_chats, unchanged_trash = permanent_delete(chats, trash, "synthetic-1", False)
    assert unchanged_chats == chats and unchanged_trash == trash
    deleted_chats, deleted_trash = permanent_delete(chats, trash, "synthetic-1", True)
    assert deleted_chats == [] and deleted_trash == []
    print("synthetic history mutation checks: PASS")


if __name__ == "__main__":
    main()
