import { CAMPAIGN_SUMMARY, MODEL_ROWS, TASK_ROWS } from './resourcesData'

export const PAGE_TITLE = 'Verity Signer'
export const VERITY_SIGNER_URL = 'https://github.com/Th0rgal/verity-signer'
export const LEAN_NATIVE_URL = 'https://github.com/Th0rgal/lean-native'
export const LEAN_SPHINCS_URL = 'https://github.com/ethereum/lean-sphincs'
export const BAOCHIP_URL = 'https://github.com/baochip/baochip-1x'

export const MERMAID_TRUST_STACK = `flowchart LR
  L1["1. ethereum/lean-sphincs<br/>(official Lean 4 spec)"] --> L2["2. 64 KB Lean 4 Signer<br/>(0 sorry, 0 choice, 0 heap)"]
  L2 --> L3["3. lean-native RV32IMAC + Sail<br/>(ELF validators + PMP/PMA)"]
  L3 -.-> L4["4. Bare-Metal C99/ASM HAL<br/>(1,480 LOC + 109 LOC headers)"]
  L4 -.-> L5["5. Baochip-1x 22nm Silicon<br/>(open RTL + IRIS backside)"]`

export function renderMarkdown(): string {
  const lines: string[] = [
    '# Verity Signer',
    '',
    'The challenge was to try to remove everything I would normally have to trust in a hardware wallet and see what is left. The pitch is that anyone can buy an open, physically inspectable chip, wire his own button and screen, flash this firmware with no OS, and review a formal proof that his key cannot be exfiltrated and that a signature only exists if he presses confirm.',
    '',
    `I built [\`verity-signer\`](${VERITY_SIGNER_URL}) for the [Dabao Open Hardware Hackathon](https://crossbar-inc.com/pages/dabao-hackathon) on the [Baochip-1x](${BAOCHIP_URL}) (\`22nm\` open-architecture silicon whose physical die can be checked non-destructively through the backside of the package under short-wave infrared light with [IRIS](https://www.bunniestudios.com/blog/2023/infra-red-in-situ-iris-inspection-of-silicon/)).`,
    '',
    `The keygen, the post-quantum signer (\`5,646\`-byte signatures), the protocol state machine, and the two-slot power-loss journal are proven in Lean 4 to implement the exact algorithm (directly against the official [\`ethereum/lean-sphincs\`](${LEAN_SPHINCS_URL}) specification, with \`0 sorry\` and \`0 Classical.choice\`) and not to leak the secret: after any call, every byte of the \`64 KB\` working buffer is proven to be zeroed except for a valid signature derived from the secret when approved by the user (\`entire_arena\`, \`no_residue\`, and \`noninterference\`).`,
    '',
    '```mermaid',
    MERMAID_TRUST_STACK,
    '```',
    '',
    `The cool thing is that this formal verification doesn't use a separate handwritten model of the firmware that has to be trusted. Instead, the certified Lean 4 code compiles directly through a custom backend ([\`lean-native\`](${LEAN_NATIVE_URL})), formally proven and translation-validated to preserve semantics down to freestanding \`RV32IMAC\` (fixed buffers, no heap, no runtime, no OS). The backend for this compiler lives in a separate repo, and it is part of my submission for this hackathon. On top of that, machine-level proofs check lowered instructions (including compressed \`RV32C\` encodings, refusal/release memory wipes, and the \`495,390\`-step randomizer \`Keccak-256\` execution) and memory isolation (\`PMP\`/\`PMA\`) directly against the official RISC-V \`Sail\` model.`,
    '',
    'The non-proven remaining glue is a tiny bare-metal HAL handling reset/trap startup, polling USB CDC, `PC13`, ReRAM, and the `OneWayCounter` peripheral. This is `1,480` lines of C99 and RV32 assembly plus `109` lines of headers in the minimal hardware build (`1,334` lines outside the `146`-line Keccak MMIO wrapper, or `2,025` lines plus `195` lines of headers when linking the resident-state Keccak templates, which are themselves proven equivalent to software Keccak in Lean), small enough to be reviewed by a human.',
    '',
    'It is also fast, because signing runs on Baochip-1x\'s hardware `Keccak-f[1600]` engine (`combohash` in the SCE), which took physical signing from `427.6 seconds` (`~7.1 minutes` in software on the chip\'s `350 MHz` VexRiscv `RV32IMAC` CPU) down to `11.53 seconds`, and then **`5.84 seconds`** (`73.2x` faster, byte-for-byte identical signature) once we kept the `WOTS+`, `FORS`, and counter-grinding sponge templates resident inside the accelerator\'s registers instead of copying `200`-byte states back and forth over MMIO. Restoring and integrity-checking the `37 KB` precomputed top Merkle tree from on-chip ReRAM takes `25.3 ms`.',
    '',
    `Signing requires a physical press on \`SW2\` (\`PC13\`), which also flips the board's hardware USB mux so the USB data lines are physically air-gapped while the chip signs and wipes RAM. Every signature attempt consumes a ticket from a strictly monotonic \`340,000\`-signature budget stored in the two-slot ReRAM journal paired with \`34\` hardware one-way counters (the theorems \`signed_only\`, \`lifetime_limit\`, and \`torn_write\` are inspectable in [\`Spec/\`](${VERITY_SIGNER_URL}/tree/main/Spec)), so a power cut or a replayed host can't buy you a second signature. In theory we would also want to prove what is displayed on screen, but I didn't receive my connector to wire it to my refurbished Ledger Flex in time, so this is what I will build next when AliExpress delivers it.`,
    '',
    '## Inference spent',
    '',
    `Across both [\`verity-signer\`](${VERITY_SIGNER_URL}) and the [\`lean-native\`](${LEAN_NATIVE_URL}) \`RV32IMAC\` / \`Sail\` backend over four days (\`Dec 12\` to \`Dec 15, 2026\`), \`${CAMPAIGN_SUMMARY.sessions}\` agent sessions ran \`${CAMPAIGN_SUMMARY.turns.toLocaleString()}\` turns on \`dgx-spark\` and processed **\`2.35 billion\` tokens** (\`${CAMPAIGN_SUMMARY.cachedM.toFixed(0)}M\` cached prefix reads at a \`${CAMPAIGN_SUMMARY.cacheHitPct}%\` hit rate, \`${CAMPAIGN_SUMMARY.uncachedM.toFixed(1)}M\` uncached new input tokens, and \`${CAMPAIGN_SUMMARY.outputM.toFixed(2)}M\` output and reasoning tokens).`,
    '',
    '### By task',
    '',
    '| Task | Sessions | Turns | Uncached in | Cached prefix | Output | Total | Share |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...TASK_ROWS.map(
      (t) =>
        `| **${t.name}** | ${t.sessions} | ${t.turns.toLocaleString()} | ${t.uncachedM.toFixed(1)}M | ${t.cachedM.toFixed(1)}M | ${t.outputM.toFixed(2)}M | **${t.totalM.toFixed(1)}M** | ${t.sharePct.toFixed(1)}% |`
    ),
    '',
    '### By model',
    '',
    '| Model | Sessions | Turns | Uncached in | Cached prefix | Output | Total | Share |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...MODEL_ROWS.map(
      (m) =>
        `| **${m.name}** | ${m.sessions} | ${m.turns.toLocaleString()} | ${m.uncachedM.toFixed(1)}M | ${m.cachedM.toFixed(1)}M | ${m.outputM.toFixed(2)}M | **${m.totalM.toFixed(1)}M** | ${m.sharePct.toFixed(1)}% |`
    ),
    ''
  ]
  return lines.join('\n')
}
