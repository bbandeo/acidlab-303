import { runBenchmarkSuite } from "./benchmark";

// Runner de navegador (solo desarrollo): `npm run dev` y abrir /creative-benchmark.html.
const result = runBenchmarkSuite();
const report = { userAgent: navigator.userAgent, ...result };
console.log(JSON.stringify(report));
document.body.textContent = JSON.stringify(report, null, 2);
