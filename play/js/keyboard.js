"use strict";

(() => {
  const port = window.visualViewport;
  if (!port) return;
  const root = document.documentElement;
  const LEAST = 120;
  const CLOSE = 70;

  port.addEventListener("resize", () => {
    const covered = port.scale > 1.01 ? 0 : Math.round(Math.max(innerHeight, root.clientHeight) - port.height);
    const typing = covered > LEAST;
    const talk = document.querySelector(".friend-history");
    const atEnd = !!talk && talk.scrollHeight - talk.scrollTop - talk.clientHeight < CLOSE;
    root.style.setProperty("--keys", typing ? `${covered}px` : "0px");
    document.body.classList.toggle("typing", typing);
    if (atEnd) talk.scrollTop = talk.scrollHeight;
    if (!typing || !Crystal.phone.small()) return;
    scrollTo(0, 0);
    document.activeElement?.scrollIntoView({ block: "nearest" });
  });
})();
