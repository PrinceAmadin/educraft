/** @type {import('next').NextConfig} */
const nextConfig = {
  /**
   * `next dev` and `next build` both write to `.next`, so running a production
   * build while a dev server is up corrupts both — the symptom is a 500 with
   * "Cannot find module ./vendor-chunks/…". Setting NEXT_DIST_DIR gives a run
   * its own output directory:
   *
   *   NEXT_DIST_DIR=.next-verify npx next build
   *   NEXT_DIST_DIR=.next-verify npx next start -p 3210
   */
  distDir: process.env.NEXT_DIST_DIR || ".next",

  reactStrictMode: true,

  /**
   * Build memory (5 Dec 2026): three production builds in a row were killed
   * for running out of memory in Vercel's 8 GB build container, during the
   * webpack compile. Next 14.2's memory guide: a production build keeps no
   * webpack cache (it is thrown away after the build anyway, and holding it
   * is what fills memory). A custom webpack config switches the separate
   * build worker off by default, so it is switched back on explicitly below.
   */
  webpack: (config, { dev }) => {
    if (config.cache && !dev) {
      config.cache = Object.freeze({ type: "memory" });
    }
    return config;
  },

  /**
   * The prompt library is read from disk at run time (src/lib/generation/prompt-loader.ts,
   * the quality gate's voice rules, the data request's checklist). Routes that start a
   * chapter, run the gate or draft a data request need prompts/ in their function
   * bundle, or Vercel's file tracing leaves it out.
   */
  experimental: {
    // Webpack compiles in its own worker (lower peak memory); see `webpack` above.
    webpackBuildWorker: true,
    // Diagrams HQ draws (src/lib/diagrams): resvg is a native module and Graphviz a 1.2 MB WebAssembly
    // build, so both are loaded from node_modules at run time rather than bundled by webpack.
    serverComponentsExternalPackages: ["@resvg/resvg-js", "@viz-js/viz"],
    outputFileTracingIncludes: {
      // The figures are lettered in Tinos (assets/fonts), read from disk when a diagram is drawn.
      "/api/admin/projects/[id]/chapters/[n]/figures": ["./assets/fonts/**/*"],
      "/api/internal/chapter-figures/run": ["./assets/fonts/**/*"],
      // Defence slides are filled into a prepared template; the drawn architecture is lettered in Tinos.
      "/api/admin/projects/[id]/presentation/**/*": ["./assets/deck-templates/**/*", "./assets/fonts/**/*"],
      "/api/worker/projects/[id]/presentation/**/*": ["./assets/deck-templates/**/*", "./assets/fonts/**/*"],
      "/api/internal/presentation/step": ["./assets/deck-templates/**/*"],
      // The publication arm: starting a paper reads the template in prompts/publication.
      "/api/admin/projects/[id]/papers": ["./prompts/publication/**/*"],
      "/api/admin/projects/[id]/quality/run": ["./prompts/**/*"],
      "/api/worker/projects/[id]/quality/run": ["./prompts/**/*"],
      "/api/admin/projects/[id]/quality/regenerate": ["./prompts/**/*"],
      // Chapter review: rebuilding from the approved chapters runs the gate (the preliminary pages read prompts/).
      "/api/admin/projects/[id]/report/rebuild": ["./prompts/**/*"],
      // Chapter gate: a chapter's check reads the voice rules in prompts/shared (the internal run, and an admin
      // upload approved at once, which waits for its check).
      "/api/internal/chapter-check/run": ["./prompts/**/*"],
      "/api/admin/projects/[id]/chapters/[n]/check": ["./prompts/**/*"],
      "/api/admin/projects/[id]/deliverables/[deliverableId]/upload": ["./prompts/**/*"],
      // D9: the orchestrator's tick starts chapters and drafts data requests; the internal gate; Start's rehearsal; Continue.
      "/api/internal/orchestrator/tick": ["./prompts/**/*", "./assets/fonts/**/*"],
      "/api/internal/quality/run": ["./prompts/**/*"],
      "/api/admin/projects/[id]/generation/start": ["./prompts/**/*"],
      "/api/admin/projects/[id]/generation/continue": ["./prompts/**/*"],
      "/api/admin/projects/[id]/data-pause": ["./prompts/**/*"],
      // D10: the preliminary-pages agent is fired inline from the two quality-run routes
      // above (already traced) and from a founder/COO-only retry route.
      "/api/admin/projects/[id]/generation/preliminary-pages": ["./prompts/**/*"],
    },
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**.amazonaws.com" },
      { protocol: "https", hostname: "res.cloudinary.com" },
    ],
  },

  async headers() {
    return [
      {
        // The service worker must never be served from a stale HTTP cache, or a
        // fix to it would not reach installed apps.
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
