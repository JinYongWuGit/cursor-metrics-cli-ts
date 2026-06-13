import esbuild from "esbuild";

const watch = process.argv.includes("--watch");

/** @type {import('esbuild').BuildOptions} */
const opts = {
  entryPoints: ["src/cli.ts"],
  outfile: "dist/cli.cjs",
  bundle: true,
  platform: "node",
  target: ["node18"],
  format: "cjs",
  sourcemap: true,
  banner: {
    js: "#!/usr/bin/env node",
  },
};

if (watch) {
  const ctx = await esbuild.context(opts);
  await ctx.watch();
  console.log("Watching...");
} else {
  await esbuild.build(opts);
}

