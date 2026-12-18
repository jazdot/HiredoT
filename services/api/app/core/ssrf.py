"""Strict SSRF validation for user-supplied public ATS/careers URLs."""
import ipaddress
import socket
from urllib.parse import urlparse


def _is_forbidden_ip(ip_str: str) -> bool:
    try:
        ip_obj = ipaddress.ip_address(ip_str)
    except ValueError:
        return True
    return (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def validate_public_http_url(raw_url: str) -> str:
    """Ensure URL is http/https and never targets localhost, link-local metadata, or private ranges."""
    url = (raw_url or "").strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc or not parsed.hostname:
        raise ValueError("URL must be a valid http(s) URL")

    host = parsed.hostname.lower().strip("[]")
    if host in ("localhost", "localhost.localdomain") or host.endswith((".local", ".internal")):
        raise ValueError("Localhost and internal hostnames are blocked")

    # Reject direct literal forbidden IPs immediately
    try:
        if _is_forbidden_ip(host):
            raise ValueError("Private, loopback, or metadata IP targets are blocked")
        return url
    except ValueError as exc:
        if "blocked" in str(exc):
            raise

    # Resolve public hostnames via DNS and inspect all returned A/AAAA addresses
    try:
        infos = socket.getaddrinfo(host, None)
        for info in infos:
            addr = info[4][0]
            if _is_forbidden_ip(addr):
                raise ValueError("Resolved target IP is private or loopback")
    except socket.gaierror:
        # Offline environments: still enforce non-internal hostname check above
        pass

    return url
