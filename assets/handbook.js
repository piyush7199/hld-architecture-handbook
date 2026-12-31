// GitHub Pages renders fenced diagrams as code and display math as TeX text.
// Leave the original content readable if a CDN or an individual diagram fails.
(() => {
  const article = document.querySelector(".markdown-body") || document.body;

  function loadScript(url) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.onload = resolve;
      script.onerror = () => reject(new Error("Could not load " + url));
      document.head.append(script);
    });
  }

  async function drawDiagrams(blocks) {
    await loadScript("https://cdn.jsdelivr.net/npm/mermaid@11.12.0/dist/mermaid.min.js");
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", suppressErrorRendering: true });
    for (const [index, block] of blocks.entries()) {
      try {
        const { svg } = await mermaid.render("handbook-diagram-" + index, block.textContent);
        const figure = document.createElement("div");
        figure.style.overflowX = "auto";
        figure.innerHTML = svg;
        block.closest("pre").replaceWith(figure);
      } catch (error) {
        console.warn("Could not render diagram", index + 1, error);
      }
    }
  }

  function prepareMath() {
    // Only pair inline dollars that touch their contents. Prices like $4 and
    // $5 stay literal. Skip code, including the source of every diagram.
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    let found = false;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement.closest("pre, code, script, style, textarea, svg")) continue;
      const text = node.data;
      if (/\\\[|\\\(|\$\$/.test(text)) {
        found = true;
      } else if (text.includes("$")) {
        const marked = text.replace(/(?<![\\$])\$(?!\s)((?:\\\$|[^$\n])+?)(?<![\s\\])\$(?![\d$])/g, "\\($1\\)");
        if (marked !== text) {
          node.data = marked;
          found = true;
        }
      }
    }
    return found;
  }

  const blocks = article.querySelectorAll("pre > code.language-mermaid");
  if (prepareMath()) {
    window.MathJax = {
      tex: { inlineMath: [["\\(", "\\)"]], displayMath: [["\\[", "\\]"], ["$$", "$$"]] },
      options: { ignoreHtmlClass: "mermaid" }
    };
    loadScript("https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-chtml.js").catch(console.warn);
  }
  if (blocks.length) drawDiagrams(blocks).catch(console.warn);
})();
