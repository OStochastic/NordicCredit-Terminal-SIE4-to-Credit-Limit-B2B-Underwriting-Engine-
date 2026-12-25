"""Pure-Python authenticated symmetric token encryption (zero native C dependencies).

Uses Python standard library primitives (PBKDF2-HMAC-SHA256 key derivation + SHA-256 CTR
keystream + Encrypt-then-MAC HMAC-SHA256) so Vercel Python serverless builds remain 100%
pure-Python while protecting stored Fortnox OAuth2 tokens at rest when TOKEN_ENCRYPTION_KEY is set.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import os

ENC_PREFIX = "enc:v1:"


class TokenCipher:
    """Optional authenticated token cipher controlled by TOKEN_ENCRYPTION_KEY."""

    def __init__(self, secret_key: str = "") -> None:
        cleaned = secret_key.strip()
        self.enabled = bool(cleaned)
        if self.enabled:
            derived = hashlib.pbkdf2_hmac(
                "sha256",
                cleaned.encode("utf-8"),
                b"nordic-credit-oauth-token-salt-v1",
                100_000,
                dklen=64,
            )
            self._enc_key = derived[:32]
            self._mac_key = derived[32:]
        else:
            self._enc_key = b""
            self._mac_key = b""

    @staticmethod
    def _keystream(enc_key: bytes, nonce: bytes, length: int) -> bytes:
        out = bytearray()
        counter = 0
        while len(out) < length:
            block = hmac.new(
                enc_key,
                nonce + counter.to_bytes(4, "big"),
                hashlib.sha256,
            ).digest()
            out.extend(block)
            counter += 1
        return bytes(out[:length])

    def encrypt(self, plaintext: str) -> str:
        if not self.enabled or not plaintext:
            return plaintext
        if plaintext.startswith(ENC_PREFIX):
            return plaintext
        nonce = os.urandom(16)
        raw = plaintext.encode("utf-8")
        stream = self._keystream(self._enc_key, nonce, len(raw))
        ciphertext = bytes(a ^ b for a, b in zip(raw, stream))
        tag = hmac.new(self._mac_key, nonce + ciphertext, hashlib.sha256).digest()
        blob = base64.urlsafe_b64encode(nonce + tag + ciphertext).decode("ascii")
        return f"{ENC_PREFIX}{blob}"

    def decrypt(self, stored: str) -> str:
        if not stored or not stored.startswith(ENC_PREFIX):
            return stored
        if not self.enabled:
            raise ValueError("Encrypted token cannot be decrypted without TOKEN_ENCRYPTION_KEY.")
        payload = base64.urlsafe_b64decode(stored[len(ENC_PREFIX) :].encode("ascii"))
        if len(payload) < 48:
            raise ValueError("Corrupted encrypted token payload.")
        nonce = payload[:16]
        tag = payload[16:48]
        ciphertext = payload[48:]
        expected_tag = hmac.new(self._mac_key, nonce + ciphertext, hashlib.sha256).digest()
        if not hmac.compare_digest(tag, expected_tag):
            raise ValueError("Encrypted token authentication tag mismatch (tampered payload).")
        stream = self._keystream(self._enc_key, nonce, len(ciphertext))
        plaintext = bytes(a ^ b for a, b in zip(ciphertext, stream))
        return plaintext.decode("utf-8")
