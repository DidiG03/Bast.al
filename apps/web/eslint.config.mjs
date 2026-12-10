import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

/** The same rules as before (next/core-web-vitals), in ESLint 9's flat config: `next lint` is gone from Next 16. */
const config = [
  ...nextCoreWebVitals,
  { ignores: [".next/**", ".open-next/**", ".wrangler/**", "node_modules/**", "next-env.d.ts", "public/**"] },
  {
    // New in this preset: React Compiler advice the old one didn't give. The code predates it and works;
    // adopting these is its own job (143 places), not part of the Next 16 upgrade.
    rules: {
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/purity": "off",
      "react-hooks/immutability": "off",
    },
  },
];

export default config;
