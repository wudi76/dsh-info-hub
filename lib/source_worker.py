import asyncio
import base64
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from io import BytesIO
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import parse_qsl, urljoin, urlparse
import xml.etree.ElementTree as ET


class TextParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.hidden = []
        self.parts = []
        self.published = ""

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "meta" and (values.get("property") or values.get("name") or values.get("itemprop")) in {
            "article:published_time", "datePublished", "pubdate",
        }:
            self.published = values.get("content") or self.published
        if tag == "time" and values.get("itemprop") == "datePublished":
            self.published = values.get("datetime") or self.published
        if tag in {"script", "style", "nav", "header", "footer", "noscript", "svg", "template"}:
            self.hidden.append(tag)
        if tag in {"p", "div", "li", "br", "pre", "section", "h1", "h2", "h3"}:
            self.parts.append(" ")

    def handle_endtag(self, tag):
        if self.hidden and self.hidden[-1] == tag:
            self.hidden.pop()

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def document(html, limit=6000):
    parser = TextParser()
    parser.feed(html or "")
    return {"body": re.sub(r"\s+", " ", "".join(parser.parts)).strip()[:limit],
            "published": parser.published}


def plain(html, limit=6000):
    return document(html, limit)["body"]


def parse_feed(raw):
    if re.search(r"<!\s*(DOCTYPE|ENTITY)", raw, re.IGNORECASE):
        raise ValueError("订阅 XML 含不支持的声明")
    root = ET.fromstring(raw)
    for node in root.iter():
        node.tag = node.tag.rsplit("}", 1)[-1]
    if root.tag.lower() not in {"rss", "feed", "rdf"}:
        raise ValueError("地址返回的内容不是 RSS 或 Atom")
    items = []
    xml_base = "{http://www.w3.org/XML/1998/namespace}base"
    for item in [*root.findall(".//item"), *root.findall("entry")]:
        def field(*names):
            for name in names:
                element = item.find(name)
                if element is not None:
                    value = "".join(element.itertext()).strip()
                    if value:
                        return value
            return ""

        published = field("pubDate", "published", "date", "updated")
        try:
            published = parsedate_to_datetime(published).isoformat()
        except (ValueError, TypeError):
            pass
        links = [node for node in item.findall("link") if node.get("rel", "alternate") == "alternate"]
        link = links[0] if links else None
        url = ""
        if link is not None:
            url = urljoin(root.get(xml_base, ""), item.get(xml_base, ""))
            url = urljoin(url, link.get(xml_base, ""))
            url = urljoin(url, link.get("href") or (link.text or "").strip())
        items.append({"id": field("guid", "id"), "url": url, "title": plain(field("title"), 500),
                      "published": published, "body": plain(field("encoded", "content", "description", "summary"))})
    return items


async def bili_identity(credential):
    from bilibili_api.utils.network import Api
    from bilibili_api.utils.utils import get_api
    # 与 SDK 的凭据检查共享同一个接口，同时读取账号资料。
    endpoint = get_api("credential")["info"]["valid"]
    info = await asyncio.wait_for(Api(credential=credential, **endpoint).result, timeout=8)
    if not isinstance(info, dict) or not isinstance(info.get("isLogin"), bool):
        raise ValueError("B 站未返回有效的登录状态")
    if not info["isLogin"]:
        return {"auth": False}
    face = info.get("face")
    avatar = ""
    if isinstance(face, str) and re.match(r"^(?:https?:)?//[a-z0-9.-]+\.(?:hdslb\.com|bilibili\.com)/", face, re.I):
        avatar = "https://" + face.split("//", 1)[1]
    return {
        "auth": True,
        "profile": {
            "nickname": str(info.get("uname") or "")[:100],
            "avatar": avatar,
        },
    }


async def bili_qr(command, auth_path):
    from bilibili_api import Credential
    import aiohttp
    import qrcode

    global login
    if command == "login":
        login = None
    elif login is None:
        return {"state": "expired"}

    endpoint = "generate" if command == "login" else "poll"
    params = {"source": "main-fe-header"} if command == "login" else {"qrcode_key": login}
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as session:
        async with session.get(
            "https://passport.bilibili.com/x/passport-login/web/qrcode/" + endpoint,
            params=params,
            headers={"User-Agent": "Mozilla/5.0", "Referer": "https://www.bilibili.com/"},
            allow_redirects=False,
        ) as response:
            if response.status != 200:
                raise ValueError(f"B 站扫码服务返回 HTTP {response.status}")
            reply = await response.json(content_type=None)
            cookies = {key.lower(): cookie.value for key, cookie in response.cookies.items()}
    result = reply.get("data")
    if reply.get("code") != 0 or not isinstance(result, dict):
        raise ValueError("B 站扫码服务未返回有效结果，请重试")

    if command == "login":
        qr_url = result.get("url")
        login = result.get("qrcode_key")
        if not qr_url or not login:
            login = None
            raise ValueError("B 站未返回有效的二维码，请重试")
        image = BytesIO()
        qrcode.make(qr_url).save(image, format="PNG")
        return {"state": "waiting", "image": "data:image/png;base64," +
                base64.b64encode(image.getvalue()).decode("ascii")}

    code = result.get("code")
    if code in (86101, 86090):
        return {"state": "waiting"}
    login = None
    if code == 86038:
        return {"state": "expired"}
    if code != 0:
        raise ValueError("B 站扫码未完成，请重新获取二维码")

    # 扫码接口可在响应 Cookie 或跨域跳转地址中返回凭据。
    query = {key.strip().lower(): value for key, value in
             parse_qsl(urlparse(result.get("url") or "").query)}
    fields = ("sessdata", "bili_jct", "dedeuserid", "buvid3")
    saved = {key: cookies.get(key) or query.get(key) for key in fields}
    saved["ac_time_value"] = result.get("refresh_token")
    if not all(saved[key] for key in fields[:3]):
        raise ValueError("扫码已确认，但 B 站未返回完整登录凭据，请重新扫码")
    try:
        identity = await bili_identity(Credential(**saved))
    except Exception:
        raise ValueError("暂时无法验证 B 站登录，请检查网络后重新扫码") from None
    if not identity["auth"]:
        raise ValueError("B 站未认可本次登录凭据，请重新扫码")
    temporary = auth_path.with_suffix(".tmp")
    try:
        temporary.write_text(json.dumps(saved), encoding="utf8")
        os.replace(temporary, auth_path)
    finally:
        temporary.unlink(missing_ok=True)
    return {"state": "connected", "profile": identity["profile"]}


async def bili(command, data, auth_path):
    from bilibili_api import Credential, comment, search, video
    import aiohttp

    global login
    if command in ("login", "poll"):
        return await bili_qr(command, auth_path)
    if command == "logout":
        auth_path.unlink(missing_ok=True)
        login = None
        return {"state": "disconnected"}
    if not auth_path.exists():
        return {"auth": False}
    credential = Credential(**json.loads(auth_path.read_text(encoding="utf8")))
    if not credential.has_sessdata():
        return {"auth": False}
    if command == "check":
        return await bili_identity(credential)
    if command == "search":
        results = await search.search_by_type(keyword=data["keyword"],
                                              search_type=search.SearchObjectType.VIDEO,
                                              order_type=search.OrderVideo.PUBDATE, page=data["page"])
        return [{"id": item["bvid"], "title": plain(item.get("title"), 500),
                 "hint": plain(item.get("description"), 500), "published": item.get("pubdate"),
                 "authorId": str(item.get("mid", ""))}
                for item in results.get("result", []) if item.get("bvid")]
    if command == "uploads":
        from bilibili_api import user
        results = await user.User(int(data["uid"]), credential=credential).get_videos(pn=data["page"])
        return [{"id": item["bvid"], "title": plain(item.get("title"), 500),
                 "hint": plain(item.get("description"), 500), "published": item.get("created")}
                for item in results.get("list", {}).get("vlist", []) if item.get("bvid")]

    target = video.Video(bvid=data["id"], credential=credential)
    info = await target.get_info()
    cid = info.get("cid") or next((page.get("cid") for page in info.get("pages", []) if page.get("cid")), None)
    if not cid:
        return {"body": ""}
    tracks = (await target.get_subtitle(cid=cid)).get("subtitles", [])
    if not tracks:
        return {"body": ""}
    track = next((t for t in tracks if t.get("lan") in ("zh", "zh-CN", "ai-zh")), tracks[0])
    url = track.get("subtitle_url") or ""
    if url.startswith("//"):
        url = "https:" + url
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname or not parsed.hostname.endswith((".bilibili.com", ".bilivideo.com", ".hdslb.com")):
        raise ValueError("字幕地址不受支持")
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=15)) as session:
        async with session.get(url, allow_redirects=False) as response:
            if response.status != 200:
                raise ValueError("无法读取字幕")
            subtitle = await response.json(content_type=None)
    body = " ".join(str(segment.get("content") or "") for segment in subtitle.get("body", [])).strip()
    comments = []
    if body and data.get("comments"):
        try:
            result = await comment.get_comments(info["aid"], comment.CommentResourceType.VIDEO,
                                                order=comment.OrderType.LIKE, credential=credential)
            comments = [plain(reply.get("content", {}).get("message"), 300)
                        for reply in (result.get("replies") or [])[:4]]
        except Exception:
            return {"body": body[:6500], "comments": [], "note": "热评读取失败"}
    return {"body": body[:6500], "comments": comments}


login = None


def main(runner):
    auth_path = Path(sys.argv[1])
    for line in sys.stdin:
        try:
            request = json.loads(line)
            command = request["command"]
            data = request.get("data") or {}
            if command == "feed":
                result = parse_feed(data["raw"])
            elif command == "html":
                result = document(data["raw"])
            else:
                result = runner.run(bili(command, data, auth_path))
            print(json.dumps({"ok": True, "result": result}, ensure_ascii=False), flush=True)
        except ModuleNotFoundError:
            print(json.dumps({"ok": False, "error": "请在资讯设置中安装 B 站运行环境"}), flush=True)
        except Exception as error:
            detail = str(error)[:200] if isinstance(error, (ET.ParseError, ValueError)) else type(error).__name__
            print(json.dumps({"ok": False, "error": detail}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    runner = asyncio.Runner()
    try:
        main(runner)
    finally:
        runner.close()
