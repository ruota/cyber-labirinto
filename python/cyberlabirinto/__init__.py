"""Cyber Labirinto — endless procedural maze for malicious bots.

Pure-stdlib ASGI/WSGI middleware. Shares the detection rules and fake-data
lists with the JavaScript core (see rules/detection.json in the repository).
"""
from .core import Labirinto, VERSION
from .middleware import LabirintoASGIMiddleware, LabirintoWSGIMiddleware

__all__ = ["Labirinto", "LabirintoASGIMiddleware", "LabirintoWSGIMiddleware", "VERSION"]
__version__ = VERSION
