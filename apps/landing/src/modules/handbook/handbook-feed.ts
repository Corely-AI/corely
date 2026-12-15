import type { CmsPostSummaryDto } from "@corely/contracts";
import { blogPostPath } from "../blog/blog-permalink";

type PublishedPost = CmsPostSummaryDto & { publishedAt: string };

const postLimit = 6;
const dateFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Europe/Berlin",
  dateStyle: "long",
});

async function listHandbookPosts(signal: AbortSignal) {
  const { cmsWorkspace, landingCms, vietnameseHandbookTag } = await import("../blog/landing-cms");
  signal.throwIfAborted();
  const workspaceSlug = cmsWorkspace();
  const posts = new Map<string, PublishedPost>();
  for (let page = 1; posts.size < postLimit; page++) {
    const result = await landingCms.listBlogPosts({
      workspaceSlug,
      tag: vietnameseHandbookTag,
      page,
      pageSize: 50,
      signal,
    });
    for (const post of result.items) {
      // Older API deployments ignore tag. Keep the handbook filtered during rollout.
      if (
        post.status === "PUBLISHED" &&
        post.publishedAt &&
        post.tags?.includes(vietnameseHandbookTag)
      ) {
        posts.set(post.slug, { ...post, publishedAt: post.publishedAt });
      }
    }
    if (!result.pageInfo.hasNextPage) {
      break;
    }
  }
  return Array.from(posts.values()).slice(0, postLimit);
}

function postItem(post: PublishedPost) {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.className = "handbook-feed-card";
  link.href = blogPostPath(post.slug);
  const title = document.createElement("span");
  title.textContent = post.title;
  const time = document.createElement("time");
  time.dateTime = post.publishedAt;
  time.textContent = dateFormat.format(new Date(time.dateTime));
  link.append(time, title);
  if (post.excerpt) {
    const summary = document.createElement("p");
    summary.textContent = post.excerpt;
    link.append(summary);
  }
  item.append(link);
  return item;
}

export function setupHandbookFeed() {
  const skeleton = document.querySelector<HTMLElement>("#handbook-feed-skeleton");
  const list = document.querySelector<HTMLElement>("#handbook-posts");
  const status = document.querySelector<HTMLElement>("#handbook-feed-status");
  const retry = document.querySelector<HTMLButtonElement>("#handbook-feed-retry");
  if (!skeleton || !list || !status || !retry) {
    return;
  }

  const load = async () => {
    retry.hidden = true;
    skeleton.hidden = false;
    status.textContent = "Đang tải bài viết…";
    const controller = new AbortController();
    let timeout: number | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timeout = window.setTimeout(() => {
        const error = new DOMException("The handbook feed timed out.", "TimeoutError");
        controller.abort(error);
        reject(error);
      }, 8000);
    });
    try {
      const posts = await Promise.race([listHandbookPosts(controller.signal), deadline]);
      list.replaceChildren(...posts.map(postItem));
      list.hidden = posts.length === 0;
      status.textContent = posts.length ? "" : "Chưa có bài mới trong sổ tay.";
    } catch {
      status.textContent = "Chưa tải được bài viết từ Corely.";
      retry.hidden = false;
    } finally {
      clearTimeout(timeout);
      skeleton.hidden = true;
    }
  };

  retry.addEventListener("click", () => {
    // Preserve keyboard focus as the retry button is hidden during the request.
    status.tabIndex = -1;
    status.focus();
    void load();
  });
  void load();
}
