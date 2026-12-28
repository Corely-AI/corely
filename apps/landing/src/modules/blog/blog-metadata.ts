import type { GetPublicCmsPostOutput } from "@corely/contracts";
import { siteConfig } from "@/shared/lib/site";
import { blogPostPath } from "./blog-permalink";
import { landingBlogImage, vietnameseHandbookTag } from "./landing-cms";

type BlogPost = GetPublicCmsPostOutput["post"];

export function blogPostMetadata(post: BlogPost) {
  const language = post.tags?.includes(vietnameseHandbookTag) ? "vi" : "en";
  const canonicalPath = blogPostPath(post.slug);
  const image = post.coverImageFileId ? landingBlogImage(post.coverImageFileId) : undefined;
  const description = post.excerpt || post.contentText.slice(0, 160) || "Corely posts and guides.";

  return {
    language,
    meta: {
      title: `${post.title} | Corely Blog`,
      description,
      canonicalPath,
      image: image ? { url: image } : undefined,
      type: "article",
    },
    structuredData: {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      headline: post.title,
      description,
      mainEntityOfPage: new URL(canonicalPath, siteConfig.siteUrl).href,
      image: image ?? new URL("/og-corely.png", siteConfig.siteUrl).href,
      inLanguage: language,
      datePublished: post.publishedAt,
      dateModified: post.updatedAt,
      publisher: { "@id": new URL("/#organization", siteConfig.siteUrl).href },
    },
  };
}
