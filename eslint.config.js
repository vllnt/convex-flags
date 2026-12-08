import { convexNode } from "@vllnt/eslint-config/convex-node";

export default [
  { ignores: ["dist/**", "coverage/**"] },
  ...convexNode,
  {
    // Scripts, the example app and config files sit outside the build tsconfig.
    languageOptions: {
      parserOptions: { project: "./tsconfig.lint.json", projectService: false },
    },
  },
];
