/* ScubaDate community: sign in, comments and the Dive Log.
   Talks to /api/scuba/* (functions/_scuba.js). Works under any base path,
   so the same file runs at mykoal.com/ and at a site root. */
(function () {
  "use strict";

  var me = document.currentScript;
  var BASE = new URL(me.src, location.href).pathname.replace(/assets\/community\.js$/, "");
  var API = "/api/scuba/";

  /* ---------- helpers ---------- */

  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || "GET", credentials: "same-origin", headers: {} };
    if (opts.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    return fetch(API + path, init).then(function (res) {
      return res
        .json()
        .catch(function () { return {}; })
        .then(function (data) {
          if (!res.ok) {
            var err = new Error(data.error || "Something went wrong. Try again.");
            err.status = res.status;
            throw err;
          }
          return data;
        });
    });
  }

  function el(tag, attrs, kids) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") node.textContent = attrs[k];
      else if (k === "class") node.className = attrs[k];
      else if (k.slice(0, 2) === "on") node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) node.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    });
    [].concat(kids || []).forEach(function (kid) {
      if (kid == null || kid === false) return;
      node.appendChild(typeof kid === "string" ? document.createTextNode(kid) : kid);
    });
    return node;
  }

  function paragraphs(text) {
    return String(text)
      .split(/\n{2,}/)
      .map(function (chunk) {
        var p = el("p");
        chunk.split("\n").forEach(function (line, i) {
          if (i) p.appendChild(el("br"));
          p.appendChild(document.createTextNode(line));
        });
        return p;
      });
  }

  function niceDate(iso) {
    var d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  function here() {
    return location.pathname + location.search;
  }

  function joinUrl(next) {
    return BASE + "join/?next=" + encodeURIComponent(next || here());
  }

  function safeNext(raw) {
    return raw && raw.charAt(0) === "/" && raw.charAt(1) !== "/" ? raw : BASE + "dive-log/";
  }

  function pageKey() {
    // Path relative to the archive root, so keys match on any domain.
    var p = location.pathname;
    return "/" + (p.indexOf(BASE) === 0 ? p.slice(BASE.length) : p.replace(/^\//, ""));
  }

  function friendly(err) {
    if (err && err.status === 503) return "Community features are almost ready. Check back soon.";
    return (err && err.message) || "Something went wrong. Try again.";
  }

  function notice(text, kind) {
    return el("p", { class: "cm-note" + (kind ? " " + kind : ""), role: kind === "err" ? "alert" : null, text: text });
  }

  var AUTH_ERRORS = {
    google_off: "Google sign in isn't switched on yet. Use a username and password for now.",
    google_cancelled: "Google sign in was cancelled.",
    google_state: "That Google sign in expired. Try again.",
    google_token: "Google sign in didn't go through. Try again.",
  };

  /* ---------- session ---------- */

  var userPromise = api("me")
    .then(function (d) { return d.user; })
    .catch(function () { return null; });
  var configPromise = api("config").catch(function () { return { google: false, ready: false }; });

  function signOut() {
    api("logout", { method: "POST", body: {} }).then(function () { location.reload(); });
  }

  function mountHeader(user) {
    var link = document.querySelector(".tabs .acct");
    if (!link) return;
    if (!user) {
      link.href = joinUrl();
      return;
    }
    var box = el("span", { class: "acct acct-in" }, [
      el("span", { class: "acct-name", text: user.username }),
      el("button", { type: "button", class: "acct-out", onclick: signOut, text: "Sign out" }),
    ]);
    link.replaceWith(box);
  }

  /* ---------- comments ---------- */

  function mountComments(host, key, user) {
    var list = el("ol", { class: "cm-list" });
    var count = el("span", { class: "cm-count" });
    var section = el("section", { class: "comments", id: "comments" }, [
      el("h2", {}, ["Comments ", count]),
      list,
    ]);
    host.appendChild(section);

    function render(comments) {
      count.textContent = comments.length ? "(" + comments.length + ")" : "";
      list.innerHTML = "";
      if (!comments.length) list.appendChild(el("li", { class: "cm-empty", text: "No comments yet. Start it off." }));
      comments.forEach(function (c) {
        var canDelete = user && (user.id === c.user_id || user.admin);
        list.appendChild(
          el("li", { class: "cm" }, [
            el("p", { class: "cm-head" }, [
              el("b", { text: c.username }),
              el("span", { text: niceDate(c.created_at) }),
              canDelete &&
                el("button", {
                  type: "button",
                  class: "cm-del",
                  text: "Delete",
                  onclick: function () {
                    if (!confirm("Delete this comment?")) return;
                    api("comments/" + c.id, { method: "DELETE" }).then(load, function (e) { alert(friendly(e)); });
                  },
                }),
            ]),
            el("div", { class: "cm-body" }, paragraphs(c.body)),
          ]),
        );
      });
    }

    function load() {
      return api("comments?page=" + encodeURIComponent(key)).then(
        function (d) { render(d.comments || []); },
        function (e) {
          list.innerHTML = "";
          list.appendChild(el("li", { class: "cm-empty", text: friendly(e) }));
        },
      );
    }

    if (user) {
      var box = el("textarea", { rows: 4, maxlength: 2000, placeholder: "Add a comment", required: true, "aria-label": "Your comment" });
      var status = el("span", { class: "cm-status", "aria-live": "polite" });
      var btn = el("button", { type: "submit", class: "btn", text: "Post comment" });
      var form = el("form", { class: "cm-form" }, [
        el("p", { class: "cm-as" }, ["Commenting as ", el("b", { text: user.username })]),
        box,
        el("div", { class: "cm-row" }, [btn, status]),
      ]);
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        btn.disabled = true;
        status.textContent = "Posting…";
        api("comments", { method: "POST", body: { page: key, body: box.value } })
          .then(function () {
            box.value = "";
            status.textContent = "";
            return load();
          })
          .catch(function (e) { status.textContent = friendly(e); })
          .then(function () { btn.disabled = false; });
      });
      section.appendChild(form);
    } else {
      section.appendChild(
        el("p", { class: "cm-signin" }, [
          el("a", { class: "btn", href: joinUrl(here() + "#comments"), text: "Sign in to comment" }),
          " New here? It takes ten seconds to join.",
        ]),
      );
    }
    load();
  }

  /* ---------- join / sign in page ---------- */

  function mountJoin(host, user, config) {
    var params = new URLSearchParams(location.search);
    var next = safeNext(params.get("next"));
    host.innerHTML = "";

    if (user) {
      host.appendChild(notice("You're signed in as " + user.username + "."));
      host.appendChild(el("p", {}, [el("a", { class: "btn", href: next, text: "Keep going" })]));
      return;
    }

    var mode = params.get("mode") === "signin" ? "signin" : "signup";
    var errBox = el("div");
    if (params.get("auth_error")) {
      errBox.appendChild(notice(AUTH_ERRORS[params.get("auth_error")] || "Sign in didn't work. Try again.", "err"));
    }

    var tabUp = el("button", { type: "button", role: "tab", text: "Create account" });
    var tabIn = el("button", { type: "button", role: "tab", text: "Sign in" });
    var user_ = el("input", { id: "j-user", name: "username", autocomplete: "username", required: true, minlength: 3, maxlength: 24, autocapitalize: "none", spellcheck: "false" });
    var pass = el("input", { id: "j-pass", name: "password", type: "password", required: true, minlength: 6 });
    var hint = el("small", { class: "j-hint" });
    var submit = el("button", { type: "submit", class: "btn j-submit" });
    var status = el("p", { class: "cm-status", "aria-live": "polite" });

    var form = el("form", { class: "j-form" }, [
      el("label", { for: "j-user", text: "Username" }),
      user_,
      el("label", { for: "j-pass", text: "Password" }),
      pass,
      hint,
      submit,
      status,
    ]);

    function setMode(m) {
      mode = m;
      tabUp.className = m === "signup" ? "on" : "";
      tabIn.className = m === "signin" ? "on" : "";
      tabUp.setAttribute("aria-selected", m === "signup");
      tabIn.setAttribute("aria-selected", m === "signin");
      submit.textContent = m === "signup" ? "Create account" : "Sign in";
      pass.setAttribute("autocomplete", m === "signup" ? "new-password" : "current-password");
      hint.textContent = m === "signup" ? "3 to 24 letters, numbers, dots or underscores. Password needs 6+ characters." : "";
      status.textContent = "";
    }
    tabUp.addEventListener("click", function () { setMode("signup"); });
    tabIn.addEventListener("click", function () { setMode("signin"); });

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      submit.disabled = true;
      status.textContent = mode === "signup" ? "Creating your account…" : "Signing you in…";
      api(mode === "signup" ? "signup" : "login", {
        method: "POST",
        body: { username: user_.value.trim(), password: pass.value },
      })
        .then(function () { location.href = next; })
        .catch(function (e) {
          status.textContent = friendly(e);
          submit.disabled = false;
        });
    });

    var google = config.google
      ? el("div", { class: "j-google" }, [
          el("a", { class: "g-btn", href: API + "auth/google?next=" + encodeURIComponent(next) }, [
            el("span", { class: "g-logo", "aria-hidden": "true", text: "G" }),
            "Sign in with Google",
          ]),
          el("p", { class: "j-or" }, [el("span", { text: "or use a username" })]),
        ])
      : null;

    host.appendChild(errBox);
    host.appendChild(google);
    host.appendChild(el("div", { class: "j-tabs", role: "tablist" }, [tabUp, tabIn]));
    host.appendChild(form);
    host.appendChild(
      el("p", { class: "j-fine", text: "By joining you confirm you're 18 or older and agree to keep it respectful. No real names of people in your stories, please." }),
    );
    setMode(mode);
  }

  /* ---------- Dive Log list ---------- */

  function mountDiveLog(host, user) {
    var list = el("div", { class: "dl-list" }, [notice("Loading stories…")]);
    host.innerHTML = "";

    if (user) {
      var title = el("input", { id: "dl-title", maxlength: 120, required: true, placeholder: "Give it a headline" });
      var body = el("textarea", { id: "dl-body", rows: 9, maxlength: 10000, required: true, placeholder: "What happened? Where did you meet? How did it go?" });
      var status = el("span", { class: "cm-status", "aria-live": "polite" });
      var btn = el("button", { type: "submit", class: "btn", text: "Post to the Dive Log" });
      var form = el("form", { class: "dl-form", hidden: true }, [
        el("label", { for: "dl-title", text: "Title" }),
        title,
        el("label", { for: "dl-body", text: "Your story" }),
        body,
        el("div", { class: "cm-row" }, [btn, status]),
      ]);
      var open = el("button", {
        type: "button",
        class: "btn",
        text: "Share your story",
        onclick: function () {
          form.hidden = false;
          open.hidden = true;
          title.focus();
        },
      });
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        btn.disabled = true;
        status.textContent = "Posting…";
        api("stories", { method: "POST", body: { title: title.value, body: body.value } })
          .then(function (d) { location.href = BASE + "dive-log/story/?id=" + d.story.id; })
          .catch(function (e) {
            status.textContent = friendly(e);
            btn.disabled = false;
          });
      });
      host.appendChild(el("div", { class: "dl-compose" }, [el("p", {}, ["Signed in as ", el("b", { text: user.username }), ". Got a story?"]), open, form]));
    } else {
      host.appendChild(
        el("div", { class: "dl-compose" }, [
          el("p", { text: "Got a dating story? Good, bad or ugly, we want it." }),
          el("a", { class: "btn", href: joinUrl(), text: "Sign in to share yours" }),
        ]),
      );
    }
    host.appendChild(list);

    api("stories").then(
      function (d) {
        list.innerHTML = "";
        var stories = d.stories || [];
        if (!stories.length) list.appendChild(notice("No stories yet. Be the first one in the water."));
        stories.forEach(function (s) {
          var href = BASE + "dive-log/story/?id=" + s.id;
          list.appendChild(
            el("article", { class: "card" }, [
              el("h2", {}, [el("a", { href: href, text: s.title })]),
              el("p", { class: "meta" }, [
                niceDate(s.created_at) + " by " + s.username,
                s.comment_count ? el("span", { class: "chip", text: s.comment_count + (s.comment_count === 1 ? " comment" : " comments") }) : null,
              ]),
              el("p", { text: s.excerpt.replace(/\s+/g, " ") + (s.more ? "…" : "") }),
              el("a", { class: "more", href: href, text: "Read the story →" }),
            ]),
          );
        });
      },
      function (e) {
        list.innerHTML = "";
        list.appendChild(notice(friendly(e), "err"));
      },
    );
  }

  /* ---------- single Dive Log story ---------- */

  function mountStory(host, user) {
    var id = new URLSearchParams(location.search).get("id") || "";
    if (!/^\d+$/.test(id)) {
      host.innerHTML = "";
      host.appendChild(notice("That story wasn't found.", "err"));
      return;
    }
    api("stories/" + id).then(
      function (d) {
        var s = d.story;
        document.title = s.title + " | Dive Log | ScubaDate.com";
        var canDelete = user && (user.id === s.user_id || user.admin);
        host.innerHTML = "";
        host.appendChild(
          el("article", { class: "post" }, [
            el("h1", { text: s.title }),
            el("p", { class: "meta" }, [
              niceDate(s.created_at) + " by " + s.username + " ",
              el("a", { class: "chip", href: BASE + "dive-log/", text: "Dive Log" }),
              canDelete &&
                el("button", {
                  type: "button",
                  class: "cm-del",
                  text: "Delete story",
                  onclick: function () {
                    if (!confirm("Delete this story and its comments?")) return;
                    api("stories/" + s.id, { method: "DELETE" }).then(
                      function () { location.href = BASE + "dive-log/"; },
                      function (e) { alert(friendly(e)); },
                    );
                  },
                }),
            ]),
            el("div", { class: "body" }, paragraphs(s.body)),
          ]),
        );
        mountComments(host, "story:" + s.id, user);
      },
      function (e) {
        host.innerHTML = "";
        host.appendChild(notice(e.status === 404 ? "That story wasn't found." : friendly(e), "err"));
        host.appendChild(el("p", {}, [el("a", { href: BASE + "dive-log/", text: "← Back to the Dive Log" })]));
      },
    );
  }

  /* ---------- boot ---------- */

  Promise.all([userPromise, configPromise]).then(function (r) {
    var user = r[0];
    var config = r[1] || {};
    mountHeader(user);

    var join = document.getElementById("join-app");
    var log = document.getElementById("divelog-app");
    var story = document.getElementById("story-app");
    if (join) return mountJoin(join, user, config);
    if (log) return mountDiveLog(log, user);
    if (story) return mountStory(story, user);

    var post = document.querySelector("main article.post");
    if (post && !document.body.hasAttribute("data-no-comments")) {
      mountComments(post.parentNode, pageKey(), user);
    }
  });
})();
