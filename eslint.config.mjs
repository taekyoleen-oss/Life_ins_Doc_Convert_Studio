import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// eslint-config-next 16 은 flat config 를 바로 내보낸다(FlatCompat 를 거치면 순환 구조 오류).
// ponytail: react-hooks 7 의 React Compiler 준비 규칙 넷 — 이 앱은 React Compiler 를 쓰지 않아 경고로만 둔다
// (ref 를 effect·콜백에서 고치는 것 등 지금 코드의 일반적인 모양을 잡는다). React Compiler 를 켤 때 error 로 올리고 고친다.
const COMPILER_RULES = {
  "react-hooks/refs": "warn",
  "react-hooks/set-state-in-effect": "warn",
  "react-hooks/immutability": "warn",
  "react-hooks/preserve-manual-memoization": "warn",
};

const eslintConfig = [
  ...nextVitals.map((c) => (c.plugins?.["react-hooks"] ? { ...c, rules: { ...c.rules, ...COMPILER_RULES } } : c)),
  ...nextTs,
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      "public/**",
    ],
  },
];

export default eslintConfig;
