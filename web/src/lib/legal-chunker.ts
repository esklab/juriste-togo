import type { Jurisdiction } from "./types";

export interface StructuralContext {
  livre: string | null;
  partie: string | null;
  titre: string | null;
  sous_titre: string | null;
  chapitre: string | null;
  section: string | null;
  sous_section: string | null;
  paragraphe: string | null;
}

export interface IngestDocumentInput {
  title: string;
  shortTitle?: string;
  jurisdiction: Jurisdiction;
  normType: string;
  hierarchyRank: number;
  referenceNumber?: string | null;
  adoptionDate?: string | null;
  sourceFile: string;
  sourceUrl?: string | null;
  isTestFixture?: boolean;
  maxChunkChars?: number;
}

export interface RawPageInput {
  pageNumber: number | null;
  text: string;
}

export interface ChunkedArticleDraft {
  chunkId: string;
  documentId: string;
  jurisdiction: Jurisdiction;
  normType: string;
  hierarchyRank: number;
  documentTitle: string;
  shortTitle: string;
  referenceNumber: string | null;
  adoptionDate: string | null;
  sourceFile: string;
  sourceUrl: string | null;
  isTestFixture: boolean;
  articleNumber: string;
  articleLabel: string;
  contextPath: string;
  structuralContext: StructuralContext;
  citation: string;
  content: string;
  embeddingText: string;
  pageStart: number | null;
  pageEnd: number | null;
  charCount: number;
  partIndex: number;
  partTotal: number;
}

type HierarchyKey = keyof StructuralContext;

const HIERARCHY_ORDER: HierarchyKey[] = [
  "livre",
  "partie",
  "titre",
  "sous_titre",
  "chapitre",
  "section",
  "sous_section",
  "paragraphe",
];

const HEADING_PATTERNS: Array<[HierarchyKey, RegExp]> = [
  ["livre", /^(LIVRE\s+(?:PREMIER|[IVXLCDM]+|\d+)\b.*)$/i],
  [
    "partie",
    /^((?:PREMI[ÈE]RE|DEUXI[ÈE]ME|TROISI[ÈE]ME|QUATRI[ÈE]ME)?\s*PARTIE\b.*)$/i,
  ],
  ["sous_titre", /^(SOUS[-‐]TITRE\s+(?:PREMIER|UNIQUE|[IVXLCDM]+|\d+)\b.*)$/i],
  ["titre", /^(TITRE\s+(?:PREMIER|PR[ÉE]LIMINAIRE|[IVXLCDM]+|\d+)\b.*)$/i],
  ["chapitre", /^(CHAPITRE\s+(?:PREMIER|UNIQUE|1ER|[IVXLCDM]+|\d+)\b.*)$/i],
  ["sous_section", /^(SOUS[-‐]SECTION\s+(?:PREMI[ÈE]RE|UNIQUE|1[ÈE]RE|[IVXLCDM]+|\d+)\b.*)$/i],
  ["section", /^(SECTION\s+(?:PREMI[ÈE]RE|UNIQUE|1[ÈE]RE|[IVXLCDM]+|\d+)\b.*)$/i],
  ["paragraphe", /^(PARAGRAPHE\s+(?:PREMIER|UNIQUE|[IVXLCDM]+|\d+)\b.*)$/i],
];

const ARTICLE_HEADER_RE =
  /^(?:(Article|ARTICLE)\s+|(Art\.)\s*)(premier|PREMIER|(?:[LRD]\.?\s*)?\d+(?:er|ère|eme|ème)?(?:[-.]\d+)*(?:\s*(?:bis|ter|quater|quinquies|sexies|septies|octies|nonies|decies))?)(?:\s*(\.[-‐]|[:.—–-])\s*(.*)|\s+(.*))?$/;

const NOISE_LINE_PATTERNS: RegExp[] = [
  /^\s*[-–—]?\s*\d{1,4}\s*[-–—]?\s*$/,
  /^\s*page\s+\d+(?:\s*\/\s*\d+|\s+sur\s+\d+)?\s*$/i,
  /^.*journal\s+officiel\s+de\s+la\s+r[ée]publique\s+togolaise\b.*$/i,
  /^\s*www\.droit[-‐]afrique\.com\b.*$/i,
  /^\s*code\s+foncier\s+et\s+domanial\s+\d+\s*$/i,
];

export function slugify(value: string): string {
  return (
    value
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "document"
  );
}

function normalizeArticleNumber(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  return cleaned.toLowerCase() === "premier" ? "1er" : cleaned;
}

function cleanPageText(rawText: string): string {
  let text = rawText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[\u00a0\u2009\u202f]/g, " ")
    .replace(/[\u2010\ufffd]/g, "-")
    .replace(/\u00ad/g, "");

  text = text.replace(
    /([a-zàâäéèêëîïôöùûüç])-\n([a-zàâäéèêëîïôöùûüç])/g,
    "$1$2"
  );

  const lines: string[] = [];
  for (const line of text.split("\n")) {
    const stripped = line.replace(/[ \t]+/g, " ").trim();
    if (!stripped) {
      lines.push("");
      continue;
    }
    if (NOISE_LINE_PATTERNS.some((p) => p.test(stripped))) {
      continue;
    }
    lines.push(stripped);
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function isLikelyHeadingSubtitle(line: string): boolean {
  if (!line || line.length > 140) return false;
  if (ARTICLE_HEADER_RE.test(line)) return false;
  if (HEADING_PATTERNS.some(([, pat]) => pat.test(line))) return false;
  if (line.endsWith(".")) return false;
  const isAllUpper = line === line.toUpperCase() && /[A-ZÀÂÄÉÈÊËÎÏÔÖÙÛÜÇ]/.test(line);
  return (
    isAllUpper ||
    /^(De |Du |Des |D'|L'|La |Le |Les |Dispositions |Règles |Principes )/.test(line)
  );
}

function isValidArticleHeader(sep: string | undefined, rest: string): boolean {
  if (!rest) return true;
  if (sep) return true;
  const first = rest[0];
  return first === first.toUpperCase() && first !== first.toLowerCase()
    ? true
    : first === "«" || first === '"' || first === "(";
}

function buildBreadcrumb(ctx: StructuralContext): string {
  return HIERARCHY_ORDER.map((k) => ctx[k])
    .filter((v): v is string => Boolean(v))
    .join(" > ");
}

function splitLongArticle(
  content: string,
  maxChars: number,
  overlapChars = 200
): string[] {
  if (content.length <= maxChars) return [content];

  let paragraphs = content
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paragraphs.length === 1) {
    paragraphs = content
      .split("\n")
      .map((p) => p.trim())
      .filter(Boolean);
  }

  const parts: string[] = [];
  let buffer: string[] = [];
  let bufferLen = 0;

  for (const para of paragraphs) {
    if (para.length > maxChars) {
      if (buffer.length > 0) {
        parts.push(buffer.join("\n"));
        buffer = [];
        bufferLen = 0;
      }
      const sentences = para.split(/(?<=[.;!?])\s+/);
      let sentBuf: string[] = [];
      let sentLen = 0;
      for (const sent of sentences) {
        if (sentBuf.length > 0 && sentLen + sent.length + 1 > maxChars) {
          parts.push(sentBuf.join(" "));
          sentBuf = [sent];
          sentLen = sent.length;
        } else {
          sentBuf.push(sent);
          sentLen += sent.length + 1;
        }
      }
      if (sentBuf.length > 0) parts.push(sentBuf.join(" "));
      continue;
    }

    const projected = bufferLen + para.length + (buffer.length > 0 ? 1 : 0);
    if (buffer.length > 0 && projected > maxChars) {
      parts.push(buffer.join("\n"));
      const last = buffer[buffer.length - 1];
      if (overlapChars > 0 && last.length <= overlapChars) {
        buffer = [last, para];
        bufferLen = last.length + 1 + para.length;
      } else {
        buffer = [para];
        bufferLen = para.length;
      }
    } else {
      buffer.push(para);
      bufferLen = projected;
    }
  }

  if (buffer.length > 0) parts.push(buffer.join("\n"));
  return parts;
}

/**
 * Découpe un texte juridique (issu d'un PDF ou d'un copier-coller Admin) en articles
 * structurés compatibles à 100 % avec le schéma Supabase `public.legal_articles`.
 */
export function chunkLegalDocument(
  pages: RawPageInput[],
  meta: IngestDocumentInput
): {
  documentId: string;
  totalArticles: number;
  chunks: ChunkedArticleDraft[];
  warnings: string[];
} {
  const maxChars = meta.maxChunkChars ?? 3500;
  const shortTitle = (meta.shortTitle || meta.title).trim();
  const documentId = `${meta.jurisdiction.toLowerCase()}__${slugify(
    meta.referenceNumber ? `${shortTitle}-${meta.referenceNumber}` : shortTitle
  )}`;

  const indexedLines: Array<{ pageNumber: number | null; line: string }> = [];
  for (const page of pages) {
    const cleaned = cleanPageText(page.text);
    if (!cleaned) continue;
    for (const line of cleaned.split("\n")) {
      indexedLines.push({ pageNumber: page.pageNumber, line });
    }
  }

  const contextState: StructuralContext = {
    livre: null,
    partie: null,
    titre: null,
    sous_titre: null,
    chapitre: null,
    section: null,
    sous_section: null,
    paragraphe: null,
  };

  interface Extracted {
    articleNumber: string;
    articleLabel: string;
    content: string;
    context: StructuralContext;
    pageStart: number | null;
    pageEnd: number | null;
  }

  const extracted: Extracted[] = [];
  let currentNumber: string | null = null;
  let currentLabel: string | null = null;
  let currentLines: string[] = [];
  let currentContext: StructuralContext | null = null;
  let currentPageStart: number | null = null;
  let currentPageEnd: number | null = null;

  const flush = () => {
    if (!currentNumber || !currentLabel || !currentContext) return;
    const body = currentLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (body) {
      extracted.push({
        articleNumber: currentNumber,
        articleLabel: currentLabel,
        content: body,
        context: { ...currentContext },
        pageStart: currentPageStart,
        pageEnd: currentPageEnd,
      });
    }
    currentNumber = null;
    currentLabel = null;
    currentLines = [];
    currentContext = null;
    currentPageStart = null;
    currentPageEnd = null;
  };

  for (let i = 0; i < indexedLines.length; i++) {
    const { pageNumber, line } = indexedLines[i];

    if (!line) {
      if (currentNumber && currentLines.length > 0 && currentLines[currentLines.length - 1] !== "") {
        currentLines.push("");
      }
      continue;
    }

    let matchedHeading: [HierarchyKey, string] | null = null;
    for (const [level, pattern] of HEADING_PATTERNS) {
      const m = line.match(pattern);
      if (m) {
        matchedHeading = [level, m[1].trim()];
        break;
      }
    }

    if (matchedHeading) {
      flush();
      const [level] = matchedHeading;
      let headingText = matchedHeading[1];

      if (
        !headingText.includes(":") &&
        !headingText.includes("—") &&
        !headingText.includes(" - ")
      ) {
        let nextIdx = i + 1;
        if (nextIdx < indexedLines.length && !indexedLines[nextIdx].line) {
          nextIdx += 1;
        }
        if (
          nextIdx < indexedLines.length &&
          isLikelyHeadingSubtitle(indexedLines[nextIdx].line)
        ) {
          headingText = `${headingText} : ${indexedLines[nextIdx].line.trim()}`;
          i = nextIdx;
        }
      }

      contextState[level] = headingText;
      const idx = HIERARCHY_ORDER.indexOf(level);
      for (const lower of HIERARCHY_ORDER.slice(idx + 1)) {
        contextState[lower] = null;
      }
      continue;
    }

    const artMatch = line.match(ARTICLE_HEADER_RE);
    if (artMatch) {
      const sep = artMatch[4];
      const rest = (sep ? (artMatch[5] ?? "") : (artMatch[6] ?? "")).trim();
      if (isValidArticleHeader(sep, rest)) {
        flush();
        const num = normalizeArticleNumber(artMatch[3]);
        currentNumber = num;
        currentLabel = `Article ${num}`;
        currentContext = { ...contextState };
        currentPageStart = pageNumber;
        currentPageEnd = pageNumber;
        currentLines = rest ? [rest] : [];
        continue;
      }
    }

    if (currentNumber) {
      currentLines.push(line);
      if (pageNumber !== null) {
        currentPageEnd = pageNumber;
      }
    }
  }

  flush();

  const warnings: string[] = [];
  if (extracted.length === 0) {
    warnings.push(
      "Aucun article détecté. Vérifiez que le texte contient des en-têtes du type « Article 1er : … », « Article 2.- … » ou qu'il ne s'agit pas d'un PDF scanné (image sans couche texte)."
    );
  }

  const chunks: ChunkedArticleDraft[] = [];
  const seenIds = new Map<string, number>();

  for (const art of extracted) {
    const contextPath = buildBreadcrumb(art.context);
    const parts = splitLongArticle(art.content, maxChars);
    const partTotal = parts.length;

    parts.forEach((partText, idx) => {
      const partIndex = idx + 1;
      let baseId = `${documentId}__art-${slugify(art.articleNumber)}`;
      if (partTotal > 1) baseId += `__p${partIndex}`;

      const count = (seenIds.get(baseId) ?? 0) + 1;
      seenIds.set(baseId, count);
      const chunkId = count === 1 ? baseId : `${baseId}__dup${count}`;

      let citation = `[${meta.jurisdiction}] ${shortTitle}`;
      if (
        meta.referenceNumber &&
        !shortTitle.toLowerCase().includes(meta.referenceNumber.toLowerCase())
      ) {
        citation += ` (${meta.referenceNumber})`;
      }
      citation += ` — ${art.articleLabel}`;
      if (contextPath) citation += ` (${contextPath})`;
      if (partTotal > 1) citation += ` [Partie ${partIndex}/${partTotal}]`;

      const headerLines = [
        `Juridiction : ${meta.jurisdiction}`,
        `Texte : ${meta.title.trim()}`,
        `Type de norme : ${meta.normType.trim()}`,
      ];
      if (meta.referenceNumber) headerLines.push(`Référence : ${meta.referenceNumber.trim()}`);
      if (contextPath) headerLines.push(`Rubrique : ${contextPath}`);
      headerLines.push(`Disposition : ${art.articleLabel}`);

      chunks.push({
        chunkId,
        documentId,
        jurisdiction: meta.jurisdiction,
        normType: meta.normType.trim(),
        hierarchyRank: meta.hierarchyRank,
        documentTitle: meta.title.trim(),
        shortTitle,
        referenceNumber: meta.referenceNumber?.trim() || null,
        adoptionDate: meta.adoptionDate?.trim() || null,
        sourceFile: meta.sourceFile,
        sourceUrl: meta.sourceUrl?.trim() || null,
        isTestFixture: Boolean(meta.isTestFixture),
        articleNumber: art.articleNumber,
        articleLabel: art.articleLabel,
        contextPath,
        structuralContext: art.context,
        citation,
        content: partText,
        embeddingText: `${headerLines.join("\n")}\n\n${partText}`,
        pageStart: art.pageStart,
        pageEnd: art.pageEnd,
        charCount: partText.length,
        partIndex,
        partTotal,
      });
    });
  }

  return {
    documentId,
    totalArticles: extracted.length,
    chunks,
    warnings,
  };
}
