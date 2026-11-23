// Behance 프로젝트 페이지를 사용자 크롬에서 읽고 영상 링크만 골라 돌려줌.
// 1) 사용자 쿠키로 바로 가져오기 → 2) 안 되면 백그라운드 탭으로 실제로 열어서 읽기.

const PROJECT = /^https:\/\/(www\.)?behance\.net\/gallery\/\d+/i;
const VID = /^(https?:)?\/\/([\w-]+\.)*(vimeo\.com|youtube\.com|youtube-nocookie\.com|youtu\.be|adobe\.io|dailymotion\.com|wistia\.(com|net)|loom\.com|streamable\.com|tiktok\.com|instagram\.com|facebook\.com|twitch\.tv)\//i;

// 영상(임베드)과 이미지를 프로젝트에 나온 순서대로 모음
function pick(stateJson) {
  const p = JSON.parse(stateJson).project.project;
  const seen = new Set(), raw = [];   // [종류, 주소, 미리보기]
  const addVid = (u) => {
    u = String(u).replace(/&amp;/g, "&");
    if (u.startsWith("//")) u = "https:" + u;
    if (/^https?:\/\//.test(u) && VID.test(u) && !seen.has(u)) { seen.add(u); raw.push(["video", u, ""]); }
  };
  const fromHtml = (h) => { const re = /<iframe[^>]*?\ssrc=["']([^"']+)/gi; let m; while ((m = re.exec(h || ""))) addVid(m[1]); };
  const addImg = (sizes) => {
    let all = ((sizes || {}).allAvailable || []).filter((x) => x && /^https:\/\//.test(x.url || ""));
    if (!all.length) return;
    // 움직이는 GIF는 "_still"(멈춘 한 장) 버전을 빼고, 원본(source)이 있으면 그걸로
    const moving = all.filter((x) => !/_still\/|_webp\/|_opt_\d/.test(x.url));
    if (moving.length) all = moving;
    const big = all.find((x) => /\/project_modules\/source\//.test(x.url))
             || all.reduce((a, b) => ((b.width || 0) > (a.width || 0) ? b : a));
    if (seen.has(big.url)) return;
    seen.add(big.url);
    const mid = all.filter((x) => (x.width || 0) >= 300).sort((a, b) => (a.width || 0) - (b.width || 0))[0];
    raw.push(["image", big.url, ((sizes.size_disp || {}).url) || (mid || big).url]);
  };
  for (const m of p.modules || []) {
    if (m.__typename === "EmbedModule") fromHtml(m.originalEmbed || m.fluidEmbed);
    else if (m.__typename === "VideoModule") fromHtml(m.embed);
    else if (m.__typename === "ImageModule") addImg(m.imageSizes);
    else if (m.__typename === "MediaCollectionModule") for (const c of m.components || []) addImg(c.imageSizes);
  }
  const t = p.name || "Behance project";
  const covers = p.covers || {};
  const all = Array.isArray(covers.allAvailable) ? covers.allAvailable : [];
  const img = (all.find((c) => c && c.type === "JPG") || all[0] || {}).url || "";
  const items = raw.map(([k, u, th], i) => ({ k, u, th, n: raw.length > 1 ? `${t} ${i + 1}` : t }));
  // v: 예전 다운로더 화면용(영상만)
  return { t, img, site: "Behance", items, v: items.filter((x) => x.k === "video").map((x) => [x.u, x.n]) };
}

const STATE_RE = /<script[^>]*id="beconfig-store_state"[^>]*>([\s\S]*?)<\/script>/;

async function viaFetch(url) {
  const r = await fetch(url, { credentials: "include" });
  const m = (await r.text()).match(STATE_RE);
  return m ? m[1] : null;
}

async function viaTab(url) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    for (let i = 0; i < 40; i++) {   // 최대 약 20초
      await new Promise((r) => setTimeout(r, 500));
      try {
        const [res] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => document.getElementById("beconfig-store_state")?.textContent || null,
        });
        if (res && res.result) return res.result;
      } catch (e) { /* 아직 로딩 중 */ }
    }
    return null;
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.type !== "expand") return;
  const url = String(msg.url || "").split("#")[0];
  if (!PROJECT.test(url)) { reply({ error: "Not a Behance project link." }); return; }
  (async () => {
    try {
      const state = (await viaFetch(url).catch(() => null)) || (await viaTab(url));
      if (!state) return reply({ error: "Couldn't read this Behance project." });
      const data = pick(state);
      reply(data.items.length ? data : { error: "No videos or images in this Behance project." });
    } catch (e) {
      reply({ error: "Couldn't read this Behance project." });
    }
  })();
  return true;   // 비동기 응답
});
