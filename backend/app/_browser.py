"""Read a single HTML document in an offline, short-lived browser context."""

import http.client
import ipaddress
import json
import re
import socket
import ssl
import sys
import time
from urllib.parse import urljoin, urlsplit
from urllib.request import getproxies

MAX_PAGE = 1_200_000

# For deployments whose system proxy uses synthetic DNS, only these exact public
# documentation hosts may use CONNECT. Never tunnel an arbitrary URL or credentials.
REFERENCE_HOSTS = frozenset(
    {
        "docs.python.org",
        "www.python.org",
        "pypi.org",
        "developer.mozilla.org",
        "playwright.dev",
        "www.iana.org",
        "www.w3.org",
        "en.wikipedia.org",
        "zh.wikipedia.org",
        "example.com",
        "example.org",
    }
)


class Refused(ValueError):
    pass


def target(url):
    # Deliberately accept only unambiguous public hostnames, without tokens in a query.
    if (
        not isinstance(url, str)
        or len(url) > 1024
        or not url.startswith("https://")
        or any(c in url for c in ("\\", "?", "#", "@"))
        or any(ord(c) < 33 or ord(c) > 126 for c in url)
        or re.search(r"(?i)%(?:0[0-9a-f]|1[0-9a-f]|7f)", url)
    ):
        raise Refused("Use a plain public HTTPS URL without parameters or a fragment.")
    try:
        parts = urlsplit(url)
        host = parts.hostname or ""
    except ValueError:
        raise Refused("Invalid HTTPS address.") from None
    if (
        not re.fullmatch(
            r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", host
        )
        or len(host) > 253
        or parts.netloc.lower() != host
        or host.endswith(
            (".local", ".internal", ".localhost", ".lan", ".home", ".onion")
        )
    ):
        raise Refused("Only public HTTPS hostnames on port 443 are supported.")
    return host, parts.path or "/"


def public_addresses(host):
    answers = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    ips = []
    for family, _, _, _, address in answers:
        ip = ipaddress.ip_address(address[0])
        if (
            family not in (socket.AF_INET, socket.AF_INET6)
            or not ip.is_global
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_unspecified
            or (
                ip.version == 6
                and (
                    ip.ipv4_mapped
                    or ip.sixtofour
                    or ip.teredo
                    or ip not in ipaddress.ip_network("2000::/3")
                )
            )
        ):
            raise Refused("Private or reserved network addresses are blocked.")
        if (family, address) not in ips:
            ips.append((family, address))
    if not ips:
        raise Refused("No public address found.")
    return ips


def local_proxy(host):
    if host not in REFERENCE_HOSTS:
        return None
    try:
        address = urlsplit(getproxies().get("https", ""))
        if (
            address.scheme == "http"
            and address.hostname in ("127.0.0.1", "::1")
            and address.port
            and not address.username
            and not address.password
            and not address.query
            and not address.fragment
            and address.path in ("", "/")
        ):
            return address.hostname, address.port
    except ValueError:
        return None
    return None


def download(url):
    host, path = target(url)
    proxy = local_proxy(host)
    if proxy:
        conn = http.client.HTTPSConnection(
            *proxy, timeout=8, context=ssl.create_default_context()
        )
        try:
            conn.set_tunnel(host, 443)
            conn.request(
                "GET",
                path,
                headers={
                    "Host": host,
                    "User-Agent": "GAIT-Studio/1.0",
                    "Accept": "text/html",
                    "Accept-Encoding": "identity",
                    "Connection": "close",
                },
            )
            with conn.getresponse() as response:
                return read_response(response)
        except ssl.SSLError:
            raise Refused("Website TLS verification failed.") from None
        finally:
            conn.close()
    # Pin the reviewed address for the connection. Use the original hostname for TLS and Host.
    candidates = public_addresses(host)
    context = ssl.create_default_context()
    deadline = time.monotonic() + 10
    stream = None
    for family, addr in sorted(
        candidates, key=lambda answer: answer[0] != socket.AF_INET
    )[:3]:
        sock = socket.socket(family, socket.SOCK_STREAM)
        sock.settimeout(max(0.25, min(4, deadline - time.monotonic())))
        try:
            sock.connect(addr)
            stream = context.wrap_socket(sock, server_hostname=host)
            break
        except ssl.SSLError:
            sock.close()
            raise Refused("Website TLS verification failed.") from None
        except OSError:
            sock.close()
    if stream is None:
        raise Refused("Cannot reach this HTTPS website.")
    with stream:
        stream.settimeout(5)
        stream.sendall(
            f"GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n"
            "User-Agent: GAIT-Studio/1.0\r\nAccept: text/html\r\nAccept-Encoding: identity\r\n\r\n".encode(
                "ascii"
            )
        )
        with http.client.HTTPResponse(stream) as response:
            response.begin()
            return read_response(response)


def read_response(response):
    if 300 <= response.status < 400:
        raise Refused("Redirect blocked. Enter the final HTTPS address for review.")
    if response.status != 200:
        raise Refused(f"Website returned HTTP {response.status}.")
    if (
        response.headers.get_content_type() != "text/html"
        or response.headers.get("Content-Encoding", "identity").lower() != "identity"
    ):
        raise Refused("Use an uncompressed HTML web page.")
    raw = response.read(MAX_PAGE + 1)
    if len(raw) > MAX_PAGE:
        raise Refused("HTML exceeds the page size limit.")
    charset = (response.headers.get_content_charset() or "utf-8").lower()
    if charset not in {
        "utf-8",
        "utf8",
        "ascii",
        "iso-8859-1",
        "windows-1252",
        "gbk",
        "gb2312",
        "gb18030",
        "big5",
    }:
        raise Refused("Unsupported HTML character encoding.")
    return raw.decode(charset, errors="replace")


def inspect_html(markup, url, query):
    from playwright.sync_api import Error, sync_playwright

    if len(markup.encode()) > MAX_PAGE:
        raise Refused("HTML exceeds the page size limit.")
    with sync_playwright() as pw:
        browser = None
        for channel in (None, "chrome", "msedge"):
            try:
                browser = pw.chromium.launch(
                    headless=True,
                    channel=channel,
                    timeout=6000,
                    chromium_sandbox=True,
                    args=[
                        "--disable-background-networking",
                        "--disable-quic",
                        "--host-resolver-rules=MAP * ~NOTFOUND",
                    ],
                )
                break
            except Error:
                continue
        if browser is None:
            raise Refused("Install Chrome, Edge or Playwright Chromium to read pages.")
        try:
            context = browser.new_context(
                java_script_enabled=False,
                service_workers="block",
                accept_downloads=False,
                offline=True,
                permissions=[],
                viewport={"width": 1200, "height": 800},
            )
            context.set_default_timeout(5000)
            entry = "https://document.invalid/"
            used = False

            def respond(route):
                nonlocal used
                if (
                    used
                    or route.request.url != entry
                    or route.request.resource_type != "document"
                ):
                    route.abort()
                    return
                used = True
                route.fulfill(
                    status=200,
                    body=markup.encode(),
                    content_type="text/html; charset=utf-8",
                    headers={
                        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
                        "X-DNS-Prefetch-Control": "off",
                        "Referrer-Policy": "no-referrer",
                    },
                )

            context.route("**/*", respond)
            page = context.new_page()
            page.goto(entry, wait_until="domcontentloaded")
            text = page.locator("body").inner_text()
            lines = [s.strip() for s in text.splitlines() if s.strip()]
            visible = [s for s in lines if query.casefold() in s.casefold()]
            excerpt = "\n".join(visible)
            headings = page.locator("h1:visible, h2:visible, h3:visible").evaluate_all(
                "(nodes) => nodes.slice(0,24).map(x => x.innerText.trim().slice(0,180))"
            )
            links = []
            if url:
                for label, href in page.locator("a[href]:visible").evaluate_all(
                    "(nodes) => nodes.slice(0,60).map(x => [x.innerText.trim().slice(0,100), x.getAttribute('href').slice(0,1025)])"
                ):
                    try:
                        address = urljoin(url, href)
                        target(address)
                    except ValueError:
                        continue
                    if label and [label, address] not in links:
                        links.append([label, address])
                    if len(links) == 12:
                        break
            return {
                "title": page.title().strip()[:250],
                "headings": headings,
                "links": links,
                "output": excerpt[:12000],
                "lines": len(lines),
                "matched": len(visible),
                "truncated": len(excerpt) > 12000,
            }
        finally:
            browser.close()


if __name__ == "__main__":
    try:
        request = json.loads(sys.stdin.buffer.read())
        url = request["url"]
        html = download(url) if url else request["html"]
        response = inspect_html(html, url, request["query"])
    except Refused as exc:
        response = {"error": str(exc)}
    except (OSError, http.client.HTTPException):
        response = {"error": "Website unavailable. Check the address and connection."}
    except Exception:  # noqa: BLE001 - never leak paths or raw worker exceptions across this boundary
        response = {"error": "Browser could not read the page. Use static HTML."}
    sys.stdout.buffer.write(json.dumps(response, ensure_ascii=False).encode("utf-8"))
