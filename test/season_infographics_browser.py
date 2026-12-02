"""Season poster approval, viewer and rollover on the ordinary mobile app entry points."""
import datetime as dt
import json
import os
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8791"
ICON = (Path(__file__).resolve().parents[1] / "public/icon-192.png").read_bytes()
FIRST = {"id": "season:25", "label": "Season", "name": "Daydream Destinations",
         "s": "2026-12-01T10:00", "e": "2027-03-01T10:00", "img": "/img/ext/season-banner.png"}
NEXT = {"id": "season:26", "label": "Season", "name": "Future Horizons",
        "s": "2027-03-01T10:00", "e": "2027-06-01T10:00"}
SEASON = {"type": "season", "seasonId": FIRST["id"]}


def image(slug, text):
    return {"url": "/infographics/g47ix/" + slug + ".webp", "alt": text,
            "label": text, "source": "Creator"}


def check(browser, width):
    page = browser.new_page(viewport={"width": width, "height": 844}, is_mobile=True,
                            has_touch=True, timezone_id="Australia/Melbourne", service_workers="block")
    page.clock.set_fixed_time(dt.datetime(2026, 12, 15, 5, tzinfo=dt.timezone.utc))
    page.add_init_script("localStorage.setItem('gofn-pin','test-season-pin')")
    old = [image("bonuses", "Season bonuses"), image("eggs", "Season eggs"), image("bonuses-repost", "Season bonuses repost")]
    incoming = image("research", "Research breakthroughs")
    queue = {"items": [{"id": "research", "title": incoming["alt"], "image": incoming["url"],
                        "creator": "Creator", "source": "discord", "publishedAt": "2026-12-10",
                        "seasonGuess": {"seasonId": FIRST["id"], "title": FIRST["name"]}},
                       # Live Discord and Telegram pictures arrive without a creator credit.
                       {"id": "uncredited", "title": "Uncredited season eggs", "image": "/infographics/g47ix/uncredited.webp",
                        "creator": "", "source": "telegram", "publishedAt": "2026-12-09",
                        "seasonGuess": {"seasonId": FIRST["id"], "title": FIRST["name"]}},
                       *[{"id": id, "linked": True, "image": old[index]["url"], "imageHash": "a" * 64}
                         for id, index in [("bonuses", 0), ("bonuses-repost", 2)]]]}
    info = {"events": {}, "seasons": {
        FIRST["id"]: {"infographics": old},
        NEXT["id"]: {"infographics": [image("future", "Next season spawns")]}
    }}
    decisions = {}

    def handler(route):
        if route.request.method == "POST":
            body = route.request.post_data_json
            assert route.request.headers["x-pin"] == "test-season-pin"
            decisions[body["id"]] = body
            route.fulfill(json={"ok": True})
        else:
            route.fulfill(json={"decisions": list(decisions.values())})

    page.route("**/api/**", lambda route: route.fulfill(status=404, json={}))
    page.route("**/api/auth/users", lambda route: route.fulfill(json={"users": []}))
    page.route("**/api/ig-decisions", handler)
    page.route("**/event-info.json*", lambda route: route.fulfill(json=info))
    page.route("**/season.json*", lambda route: route.fulfill(json={"items": [FIRST, NEXT]}))
    page.route("**/infographic-queue.json*", lambda route: route.fulfill(json=queue))
    for mask in ("**/infographic-thumbs/**", "**/infographics/**", "**/img/ext/season-banner.png"):
        page.route(mask, lambda route: route.fulfill(body=ICON, content_type="image/png"))

    page.goto(BASE + "/", wait_until="domcontentloaded")
    page.wait_for_function("window.GODETAIL && window.GOINFOGRAPHIC && window.GOSEASON")
    thumbnail = page.locator('#t1-season [data-ig-season-thumb]').first
    thumbnail.wait_for(state="visible")
    assert thumbnail.locator("img").evaluate("image => image.getAttribute('data-thumb-url').includes('/infographic-thumbs/')")
    page.locator('#t1-season [data-open="season:25"]').click()
    gallery = page.locator('#evd [data-season-infographics="season:25"]')
    gallery.wait_for()
    assert gallery.locator("button").count() == 2
    assert page.locator("#evd img[src*='season-banner.png']").count() == 1
    gallery.get_by_role("button", name="Season eggs Creator").click()
    viewer = page.get_by_role("dialog", name="Season infographics")
    viewer.wait_for()
    assert viewer.locator(".goinfo-poster img").count() == 2
    assert viewer.locator(".goinfo-poster img").first.get_attribute("alt") == "Season eggs"
    assert viewer.locator("img[src*='season-banner']").count() == 0
    assert viewer.evaluate("el => el.scrollWidth <= innerWidth + 2")
    page.keyboard.press("Escape")
    viewer.wait_for(state="hidden")
    assert gallery.is_visible()
    page.locator("#evd-x").click()

    page.wait_for_function("document.documentElement.getAttribute('data-role') === 'owner'")
    page.locator("#hmenu").click()
    pick = page.locator('#igreview article[data-id="research"]')
    pick.wait_for()
    # Regression: tapping Attach to Season on an uncredited picture must say why, on screen, next to the button.
    uncredited = page.locator('#igreview article[data-id="uncredited"]')
    uncredited.locator("[data-ig-season-save]").scroll_into_view_if_needed()
    uncredited.locator("[data-ig-season-save]").tap()
    refusal = uncredited.locator(".igr-msg")
    refusal.wait_for()
    assert "creator" in refusal.inner_text().lower()
    assert refusal.evaluate("el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }")
    assert page.locator("#igreview .igr-msg[role=status]").count() == 1
    assert "uncredited" not in decisions
    assert pick.locator("[data-ig-season-choice]").input_value() == FIRST["id"]
    pick.locator("[data-ig-season-save]").click()
    page.locator('[data-ig-season-unlink="season:25"]').wait_for(state="attached")
    done = page.locator("#igreview .igr-msg[role=status]")
    assert "Attached to the season" in done.inner_text()
    assert done.evaluate("el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }")
    assert decisions["research"]["targets"] == [SEASON]
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("window.GOINFOGRAPHIC && window.GOSEASON")
    page.locator('#tabs [data-tab="now"]').click()
    page.locator('#t1-season [data-open="season:25"]').click()
    gallery.wait_for()
    assert gallery.locator("button").count() == 3, "Saved owner decision is shown while publication is pending"
    page.locator("#evd-x").click()

    page.clock.set_fixed_time(dt.datetime(2027, 3, 5, 5, tzinfo=dt.timezone.utc))
    page.evaluate("document.dispatchEvent(new Event('gofn-season-ready')); document.dispatchEvent(new Event('gofn-state'))")
    page.locator('#t1-season [data-open="season:26"]').wait_for()
    assert page.locator('#t1-season [data-open="season:25"]').count() == 0
    page.locator('#t1-season [data-ig-season-thumb]').click()
    viewer.wait_for()
    assert viewer.locator(".goinfo-poster img").count() == 1
    assert viewer.locator(".goinfo-poster img").first.get_attribute("alt") == "Next season spawns"
    page.context.close()
    print(f"PASS season posters, approval and rollover at {width}px")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        engine = os.environ.get("GO_FIELD_NOTES_TEST_BROWSER", "chromium")
        options = {"executable_path": os.environ["GOFN_CHROMIUM_BINARY"]} if os.environ.get("GOFN_CHROMIUM_BINARY") else {}
        browser = getattr(playwright, engine).launch(**options)
        try:
            for width in (320, 390, 430):
                check(browser, width)
        finally:
            browser.close()
