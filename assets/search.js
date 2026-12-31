(() => {
  const template = document.getElementById("topic-search-template");
  const search = template.content.firstElementChild.cloneNode(true);
  document.querySelector(".markdown-body").prepend(search);

  const field = search.querySelector("input");
  const popup = search.querySelector(".topic-popup");
  const list = search.querySelector("[role=listbox]");
  const status = search.querySelector("[role=status]");
  const collator = new Intl.Collator("en", { numeric: true });
  let topics;
  let loading = false;
  let active = -1;
  let dismissed = false;

  function normalize(text) {
    return text.toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim();
  }

  function score(topic, query) {
    if (topic.number === query || topic.name === query) return 0;
    if (topic.number.startsWith(query) || topic.name.startsWith(query)) return 1;
    if (topic.name.split(" ").includes(query)) return 2;
    if (topic.name.includes(query)) return 3;
    return query.split(" ").every(word => topic.terms.includes(word)) ? 4 : Infinity;
  }

  function close() {
    popup.hidden = true;
    field.setAttribute("aria-expanded", "false");
    field.removeAttribute("aria-activedescendant");
    active = -1;
  }

  function show(message) {
    status.textContent = message;
    popup.hidden = false;
    field.setAttribute("aria-expanded", "true");
  }

  function update() {
    close();
    list.replaceChildren();
    const query = normalize(field.value);
    if (dismissed || !query || document.activeElement !== field) return;
    if (!topics) return show(loading ? "Loading topics…" : "Search unavailable. Try again in a moment.");

    const results = topics.map(topic => ({ topic, rank: score(topic, query) }))
      .filter(result => Number.isFinite(result.rank))
      .sort((a, b) => a.rank - b.rank || collator.compare(a.topic.title, b.topic.title))
      .slice(0, 10);

    results.forEach(({ topic }, index) => {
      const link = document.createElement("a");
      link.id = "topic-" + index;
      link.href = topic.url;
      link.tabIndex = -1;
      link.setAttribute("role", "option");
      link.setAttribute("aria-selected", "false");
      const group = document.createElement("small");
      group.textContent = topic.section;
      link.append(group, topic.title);
      list.append(link);
    });
    show(results.length ? "" : "No matching topics. Try a different name or number.");
  }

  async function load() {
    if (topics || loading) return;
    loading = true;
    try {
      const response = await fetch(search.dataset.index);
      if (!response.ok) throw new Error(response.statusText);
      const entries = await response.json();
      topics = entries.map(entry => {
        const title = normalize(entry.title);
        const number = title.match(/^\d+(?:\.\d+)+\b/)?.[0] || "";
        const name = title.slice(number.length).trim().replace(/^design (an? )?/, "");
        const slug = entry.url.split("/").filter(Boolean).pop().replace(/\.html$/, "");
        return { ...entry, number, name, terms: normalize([title, entry.section, slug].join(" ")) };
      });
    } catch (error) {
      console.warn("Unable to load handbook topics", error);
    } finally {
      loading = false;
      update();
    }
  }

  function searchTopics() {
    dismissed = false;
    load();
    update();
  }

  field.addEventListener("focus", searchTopics);
  field.addEventListener("input", searchTopics);
  field.addEventListener("click", () => {
    if (popup.hidden) searchTopics();
  });
  field.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      dismissed = true;
      close();
      return;
    }
    if (popup.hidden || !list.childElementCount) return;
    if (event.key === "Enter") {
      event.preventDefault();
      list.children[Math.max(0, active)].click();
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const size = list.childElementCount;
    if (active >= 0) list.children[active].setAttribute("aria-selected", "false");
    if (event.key === "ArrowDown") active = (active + 1) % size;
    else active = (active <= 0 ? size : active) - 1;
    const option = list.children[active];
    option.setAttribute("aria-selected", "true");
    field.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  });

  document.addEventListener("keydown", event => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey ||
        event.target.closest("input, textarea, select, [contenteditable]")) return;
    event.preventDefault();
    field.focus();
    field.select();
  });
  document.addEventListener("pointerdown", event => {
    if (!search.contains(event.target)) close();
  });
  search.addEventListener("focusout", event => {
    if (!search.contains(event.relatedTarget)) close();
  });
})();
