import { normalizeStatusUrl } from "./utils.js";

export function extractHashtagsFromText(text) {
  return [...new Set(String(text || "").match(/#[\p{L}\p{N}_]+/gu) || [])];
}

function optionEnabled(options, keys, fallback = false) {
  for (const key of keys) {
    const value = options?.[key];
    if (value === undefined || value === null || value === "") {
      continue;
    }
    if (typeof value === "boolean") {
      return value;
    }
    return !/^(0|false|no|off)$/i.test(String(value).trim());
  }
  return fallback;
}

function commentLimitFromOptions(options) {
  const value = options.maxComments ?? options["max-comments"] ?? 20;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 100) : 20;
}

function commentFromArticle(article, position, isFirstComment = false) {
  return {
    position,
    post_id: article.post_id,
    canonical_url: article.canonical_url,
    author_handle: article.author_handle,
    author_name: article.author_name,
    created_at: article.created_at,
    text: article.full_text,
    metrics: article.metrics || {},
    is_first_comment: isFirstComment || undefined
  };
}

export async function extractPostFromPage(page, inputUrl, options = {}) {
  const normalizedInput = normalizeStatusUrl(inputUrl);
  const extracted = await page.evaluate(({ targetPostId, fallbackCanonicalUrl }) => {
    const clean = (value) => String(value || "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    const absoluteUrl = (href) => {
      try {
        return new URL(href, location.href).href;
      } catch {
        return null;
      }
    };

    const statusFromHref = (href) => {
      const absolute = absoluteUrl(href);
      if (!absolute) {
        return null;
      }
      try {
        const url = new URL(absolute);
        const host = url.hostname.toLowerCase().replace(/^www\./, "");
        if (!["x.com", "twitter.com", "mobile.twitter.com"].includes(host)) {
          return null;
        }
        const match = url.pathname.match(/^\/([^/]+)\/status(?:es)?\/(\d+)/i);
        if (!match) {
          return null;
        }
        return {
          post_id: match[2],
          author_handle: decodeURIComponent(match[1]),
          url: `https://x.com/${decodeURIComponent(match[1])}/status/${match[2]}`
        };
      } catch {
        return null;
      }
    };

    const uniqueBy = (items, keyFn) => {
      const seen = new Set();
      const out = [];
      for (const item of items) {
        const key = keyFn(item);
        if (!key || seen.has(key)) {
          continue;
        }
        seen.add(key);
        out.push(item);
      }
      return out;
    };

    const parseMetrics = (article) => {
      const labels = [...article.querySelectorAll("[aria-label]")]
        .map((node) => clean(node.getAttribute("aria-label")))
        .filter(Boolean);
      const text = clean(article.innerText);
      const joined = `${labels.join("\n")}\n${text}`;
      const metrics = { raw_labels: labels.slice(0, 80) };
      const patterns = [
        ["replies", /([\d.,]+[KMBkmb万千亿]?)\s+(?:repl(?:y|ies)|回复)/i],
        ["reposts", /([\d.,]+[KMBkmb万千亿]?)\s+(?:repost(?:s)?|转帖|转发)/i],
        ["likes", /([\d.,]+[KMBkmb万千亿]?)\s+(?:like(?:s)?|喜欢|点赞)/i],
        ["views", /([\d.,]+[KMBkmb万千亿]?)\s+(?:view(?:s)?|查看|浏览)/i],
        ["bookmarks", /([\d.,]+[KMBkmb万千亿]?)\s+(?:bookmark(?:s)?|书签|收藏)/i]
      ];
      for (const [key, pattern] of patterns) {
        const match = joined.match(pattern);
        if (match) {
          metrics[key] = match[1];
        }
      }
      return metrics;
    };

    const extractArticle = (article, index) => {
      const statusLinks = uniqueBy(
        [...article.querySelectorAll('a[href*="/status/"], a[href*="/statuses/"]')]
          .map((anchor) => statusFromHref(anchor.getAttribute("href")))
          .filter(Boolean),
        (item) => item.post_id
      );
      const primaryStatus = statusLinks.find((item) => item.post_id === targetPostId) || statusLinks[0] || null;
      const time = article.querySelector("time[datetime]");
      const tweetTextNodes = [...article.querySelectorAll('[data-testid="tweetText"]')];
      const tweetTexts = tweetTextNodes.map((node) => clean(node.innerText)).filter(Boolean);
      const userNameNode = article.querySelector('[data-testid="User-Name"]');
      const userNameText = clean(userNameNode?.innerText || "");
      const displayName = clean(userNameText.split("\n")[0] || "");
      const fullText = tweetTexts.length > 0 ? tweetTexts.join("\n\n") : clean(article.innerText);
      const mediaImages = [...article.querySelectorAll("img[src]")]
        .map((img) => ({
          type: "image",
          url: img.currentSrc || img.src,
          alt: clean(img.alt),
          width: img.naturalWidth || null,
          height: img.naturalHeight || null
        }))
        .filter((item) => item.url && (/pbs\.twimg\.com\/media/.test(item.url) || item.alt));
      const videos = [...article.querySelectorAll("video")]
        .map((video) => ({
          type: "video_or_gif",
          url: video.currentSrc || video.src || null,
          poster: video.poster || null,
          width: video.videoWidth || null,
          height: video.videoHeight || null
        }))
        .filter((item) => item.url || item.poster);
      const links = uniqueBy(
        [...article.querySelectorAll("a[href]")]
          .map((anchor) => {
            const href = absoluteUrl(anchor.getAttribute("href"));
            if (!href) {
              return null;
            }
            return {
              url: href,
              text: clean(anchor.innerText),
              aria_label: clean(anchor.getAttribute("aria-label"))
            };
          })
          .filter(Boolean),
        (item) => `${item.url}|${item.text}`
      );
      const externalLinks = links.filter((link) => {
        try {
          const host = new URL(link.url).hostname.toLowerCase().replace(/^www\./, "");
          return !["x.com", "twitter.com", "mobile.twitter.com"].includes(host);
        } catch {
          return false;
        }
      });
      const hashtags = [...new Set((fullText.match(/#[\p{L}\p{N}_]+/gu) || []))];
      const replyLine = clean(fullText.split("\n").find((line) => /^(Replying to|回复给|回复)/i.test(line)) || "");
      const mentionedHandles = [...new Set((fullText.match(/@[A-Za-z0-9_]{1,15}/g) || []))];
      const quotedLinks = statusLinks.filter((item) => item.post_id !== targetPostId);
      return {
        index,
        post_id: primaryStatus?.post_id || null,
        canonical_url: primaryStatus?.url || null,
        status_links: statusLinks,
        author_handle: primaryStatus?.author_handle || null,
        author_name: displayName || null,
        created_at: time?.getAttribute("datetime") || null,
        full_text: fullText,
        expanded_text: fullText,
        quoted_links: quotedLinks,
        reply_to: replyLine || mentionedHandles.length ? { line: replyLine || null, mentioned_handles: mentionedHandles } : null,
        media: [...mediaImages, ...videos],
        external_links: externalLinks,
        hashtags,
        metrics: parseMetrics(article),
        raw_text: clean(article.innerText)
      };
    };

    const articles = [...document.querySelectorAll("article")].map(extractArticle);
    let targetIndex = articles.findIndex((article) => article.post_id === targetPostId);
    if (targetIndex < 0) {
      targetIndex = articles.findIndex((article) => article.created_at);
    }
    const target = articles[targetIndex] || null;
    return {
      page_url: location.href,
      page_title: document.title,
      fallback_canonical_url: fallbackCanonicalUrl,
      target_index: targetIndex,
      target,
      articles
    };
  }, {
    targetPostId: normalizedInput.postId,
    fallbackCanonicalUrl: normalizedInput.canonicalUrl
  });

  const target = extracted.target || {};
  const includeFirstComment = optionEnabled(options, ["includeFirstComment", "include-first-comment"]);
  const includeComments = optionEnabled(options, ["includeComments", "include-comments"]);
  const maxComments = commentLimitFromOptions(options);
  const commentSources = [];
  if ((includeFirstComment || includeComments) && extracted.target_index >= 0) {
    const seen = new Set();
    const limit = includeComments ? maxComments : 1;
    for (const [index, article] of extracted.articles.entries()) {
        if (index <= extracted.target_index) {
          continue;
        }
        if (!article.created_at && !article.full_text && !article.canonical_url) {
          continue;
        }
        if (article.post_id === target.post_id) {
          continue;
        }
        const key = article.post_id || article.canonical_url || `${index}:${article.full_text}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        commentSources.push({ article, index });
        if (commentSources.length >= limit) {
          break;
        }
    }
  }
  const firstCommentSource = (includeFirstComment || includeComments) ? commentSources[0] || null : null;
  const comments = includeComments
    ? commentSources.slice(0, maxComments).map(({ article }, index) => commentFromArticle(article, index + 1, index === 0))
    : [];
  const threadContext = extracted.articles
    .filter((article) => article.created_at || article.full_text || article.canonical_url)
    .map((article, index) => ({
      position: extracted.target_index >= 0 ? index - extracted.target_index : index,
      post_id: article.post_id,
      canonical_url: article.canonical_url,
      author_handle: article.author_handle,
      author_name: article.author_name,
      created_at: article.created_at,
      text: article.full_text,
      is_first_comment: firstCommentSource?.index === index || undefined
    }));
  const firstComment = firstCommentSource
    ? {
      post_id: firstCommentSource.article.post_id,
      canonical_url: firstCommentSource.article.canonical_url,
      author_handle: firstCommentSource.article.author_handle,
      author_name: firstCommentSource.article.author_name,
      created_at: firstCommentSource.article.created_at,
      text: firstCommentSource.article.full_text
    }
    : null;
  const quoted = target.quoted_links?.[0]
    ? {
      url: target.quoted_links[0].url,
      post_id: target.quoted_links[0].post_id,
      author_handle: target.quoted_links[0].author_handle,
      text: null
    }
    : null;
  return {
    post_id: target.post_id || normalizedInput.postId,
    canonical_url: target.canonical_url || normalizedInput.canonicalUrl,
    author_handle: target.author_handle || normalizedInput.handle,
    author_name: target.author_name || null,
    created_at: target.created_at || null,
    full_text: target.full_text || "",
    expanded_text: target.expanded_text || target.full_text || "",
    thread_context: threadContext,
    comments,
    first_comment: firstComment,
    quoted_post: quoted,
    reply_to: target.reply_to || null,
    media: target.media || [],
    external_links: target.external_links || [],
    hashtags: target.hashtags || extractHashtagsFromText(target.full_text),
    metrics: target.metrics || {},
    parse_status: target.full_text || target.created_at ? "ok" : "partial",
    error_message: target.full_text || target.created_at ? null : "Target article was not confidently parsed",
    page_url: extracted.page_url,
    page_title: extracted.page_title
  };
}
