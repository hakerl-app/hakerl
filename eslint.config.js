// @ts-check
import path from "node:path";

import js from "@eslint/js";
import prettier from "eslint-config-prettier/flat";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import { reactRefresh } from "eslint-plugin-react-refresh";
import { defineConfig, includeIgnoreFile } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

const root = import.meta.dirname;
const webFiles = ["apps/web/**/*.{ts,tsx}"];

export default defineConfig(
  // Everything git ignores (dist, coverage, node_modules, ...) is ignored by ESLint too.
  includeIgnoreFile(path.join(root, ".gitignore")),

  { linterOptions: { reportUnusedDisableDirectives: "error" } },

  js.configs.recommended,

  // TypeScript: type-aware rules for every package, one tsconfig per package.
  {
    files: [tseslint.globs.ts],
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: root,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
    },
  },

  // Node code: backend, shared tooling and config files.
  {
    files: [
      "apps/api/**/*.ts",
      "apps/extension/scripts/**/*.ts",
      "e2e/**/*.ts",
      "**/*.config.{js,ts}",
      "**/*.{mjs,cjs}",
    ],
    languageOptions: { globals: globals.node },
  },

  // The browser extension (F7): pages and background of the browser, `chrome` from its types.
  {
    files: ["apps/extension/src/**/*.ts"],
    languageOptions: { globals: { ...globals.browser, ...globals.webextensions } },
  },

  // Browser code: React, hooks, fast refresh, accessibility.
  {
    files: webFiles,
    extends: [
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite(),
      jsxA11y.flatConfigs.strict,
    ],
    languageOptions: { globals: globals.browser },
    rules: {
      // The drawn boxes of components/ui/checkbox.tsx hold a real input: a label around one
      // of them is tied to a control, which the rule cannot see through the component.
      "jsx-a11y/label-has-associated-control": [
        "error",
        { controlComponents: ["Checkbox", "Check", "Radio"], depth: 3 },
      ],
    },
  },

  // Classic browser script that runs before the app (no modules, no build step).
  {
    files: ["apps/web/public/**/*.js"],
    languageOptions: { globals: globals.browser, sourceType: "script" },
  },

  // NestJS: modules are empty decorated classes, and option objects are declared as classes.
  {
    files: ["apps/api/**/*.ts"],
    rules: {
      "@typescript-eslint/no-extraneous-class": ["error", { allowWithDecorator: true }],
      "@typescript-eslint/no-unsafe-class-instance-assignment": "off",
    },
  },

  // A filter of rights that is spread into a query must not be overwritten by a key of the same
  // name beside it: the query would then find what the user may not see.
  {
    files: ["apps/api/src/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...["name", "property.name"].flatMap((callee) =>
          [
            ["/^taskActiveWhere$/", "AND"],
            ["/^(projectAccessible|accessible|active|taskVisible|visible)Where$/", "OR"],
          ].map(([filter, key]) => ({
            selector: `ObjectExpression:has(> SpreadElement[argument.callee.${callee}=${filter}]) > Property[key.name="${key}"]`,
            message: `This ${key} overwrites the ${key} of the filter of rights. Put one of them into an AND.`,
          })),
        ),
      ],
    },
  },

  // Tests may be looser.
  {
    files: ["**/*.{test,spec}.{ts,tsx}", "**/test/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-non-null-assertion": "off",
      // HTTP response bodies (supertest) are untyped by nature.
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "react-refresh/only-export-components": "off",
    },
  },

  // Must stay last: turns off every rule that conflicts with Prettier.
  prettier,
);
