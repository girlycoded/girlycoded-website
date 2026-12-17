
import fs from "node:fs";
import path from "node:path";

const INCLUDE_RE =
  /<!--#\s*include\b([\s\S]*?)-->/g;

const LAYOUT_RE =
  /<!--#\s*layout\b([\s\S]*?)-->/;

const BLOCK_RE =
  /<!--#\s*block\s+name=(["'])(.*?)\1\s*-->([\s\S]*?)<!--#\s*endblock\s*-->/g;

export default function ssiPlugin(options = {}) {
  let root = process.cwd();

  const maxDepth = options.maxDepth ?? 32;

  function warn(message) {
    console.warn(`[vite-ssi] ${message}`);
  }

  function getAttr(attributes, name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    return attributes.match(
      new RegExp(`${escaped}\\s*=\\s*(["'])(.*?)\\1`, "i")
    )?.[2];
  }

  // Resolve paths relative to the file containing the directive.
  function resolvePath(request, fromFile) {
    if (!request) return null;

    let resolved;

    if (request.startsWith("~/")) {
      resolved = path.resolve(root, request.slice(2));
    } else if (request.startsWith("/")) {
      resolved = path.resolve(root, request.slice(1));
    } else {
      resolved = path.resolve(path.dirname(fromFile), request);
    }

    const relative = path.relative(root, resolved);

    if (
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      warn(`Path outside project root: ${request}`);
      return null;
    }

    return resolved;
  }

  // Extract named blocks from a page.
  function extractBlocks(source) {
    const blocks = new Map();

    const body = source.replace(
      BLOCK_RE,
      (_match, _quote, name, content) => {
        blocks.set(name.trim(), content);
        return "";
      }
    );

    // A page without explicit blocks becomes the content block.
    if (blocks.size === 0) {
      blocks.set("content", source);
    } else if (!blocks.has("content") && body.trim()) {
      blocks.set("content", body);
    }

    return blocks;
  }

  // Process includes recursively.
  function expandIncludes(source, fromFile, stack, depth) {
    if (depth > maxDepth) {
      warn(`Maximum SSI depth exceeded: ${fromFile}`);
      return "";
    }

    return source.replace(
      INCLUDE_RE,
      (_match, attributes) => {
        const request = getAttr(attributes, "file");
        const target = resolvePath(request, fromFile);

        if (!target) return "";

        if (!fs.existsSync(target)) {
          warn(`Include not found: ${target}`);
          return "";
        }

        return renderFile(target, stack, depth + 1);
      }
    );
  }

  // Render a layout using the page's named blocks.
  function renderLayout(layoutPath, pageBlocks, stack, depth) {
    if (depth > maxDepth) {
      warn(`Maximum SSI depth exceeded: ${layoutPath}`);
      return "";
    }

    if (stack.has(layoutPath)) {
      warn(`Circular layout reference: ${layoutPath}`);
      return "";
    }

    if (!fs.existsSync(layoutPath)) {
      warn(`Layout not found: ${layoutPath}`);
      return "";
    }

    const layoutStack = new Set(stack);
    layoutStack.add(layoutPath);

    let layout = fs.readFileSync(layoutPath, "utf8");

    // Replace block placeholders with page content.
    // If no page block exists, use the layout's default content.
    layout = layout.replace(
      BLOCK_RE,
      (_match, _quote, name, defaultContent) => {
        name = name.trim();

        if (pageBlocks.has(name)) {
          return pageBlocks.get(name);
        }

        return defaultContent;
      }
    );

    // Process includes inside the completed layout.
    return expandIncludes(
      layout,
      layoutPath,
      layoutStack,
      depth + 1
    );
  }

  // Render an individual HTML file.
  function renderFile(filePath, stack = new Set(), depth = 0, sourceOverride) {
    const fullPath = path.resolve(filePath);

    if (depth > maxDepth) {
      warn(`Maximum SSI depth exceeded: ${fullPath}`);
      return "";
    }

    if (stack.has(fullPath)) {
      warn(`Circular include detected: ${fullPath}`);
      return "";
    }

    if (sourceOverride === undefined && !fs.existsSync(fullPath)) {
      warn(`File not found: ${fullPath}`);
      return "";
    }

    const nextStack = new Set(stack);
    nextStack.add(fullPath);

    const source =
      sourceOverride ?? fs.readFileSync(fullPath, "utf8");

    // Check for a layout declaration.
    const layoutMatch = source.match(LAYOUT_RE);

    if (!layoutMatch) {
      return expandIncludes(source, fullPath, nextStack, depth);
    }

    // Resolve the layout path relative to this page.
    const layoutRequest = getAttr(layoutMatch[1], "file");
    const layoutPath = resolvePath(layoutRequest, fullPath);

    if (!layoutPath) return "";

    // Remove the layout declaration.
    const pageSource = source.replace(LAYOUT_RE, "");

    // Extract and process page blocks.
    const rawBlocks = extractBlocks(pageSource);
    const pageBlocks = new Map();

    for (const [name, content] of rawBlocks) {
      pageBlocks.set(
        name,
        expandIncludes(content, fullPath, nextStack, depth + 1)
      );
    }

    return renderLayout(
      layoutPath,
      pageBlocks,
      nextStack,
      depth + 1
    );
  }

  return {
    name: "vite-ssi",

    configResolved(config) {
      root = config.root;
    },

    transformIndexHtml(html, ctx) {
      const entry = ctx.filename
        ? path.isAbsolute(ctx.filename)
          ? ctx.filename
          : path.resolve(root, ctx.filename)
        : path.join(root, "index.html");

      return renderFile(entry, new Set(), 0, html);
    },

    // Reload the page when an HTML partial or layout changes.
    handleHotUpdate({ file, server }) {
      if (/\.(html)$/i.test(file)) {
        server.ws.send({ type: "full-reload" });
      }
    },
  };
}
