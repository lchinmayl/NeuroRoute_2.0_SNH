import { runCompetitionBenchmark } from "../src/lib/benchmark/runner";

async function main() {
  const sizeArg = Number(process.argv[2] || 500);
  const res = await runCompetitionBenchmark({
    datasetSize: sizeArg,
    name: `CLI Evaluation Run (${sizeArg} Cases)`,
  });
  console.log(`\n=== ${res.name} ===`);
  console.table(res.scorecard);
  console.log("\n=== Decision Model Shootout ===");
  console.table(res.decisionShootout);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
