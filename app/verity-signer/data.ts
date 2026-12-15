import { CAMPAIGN_SUMMARY, MODEL_ROWS, TASK_ROWS } from './resourcesData'

export const PAGE_TITLE = 'Verity Signer'
export const VERITY_SIGNER_URL = 'https://github.com/Th0rgal/verity-signer'
export const LEAN_NATIVE_URL = 'https://github.com/Th0rgal/lean-native'
export const LEAN_SPHINCS_URL = 'https://github.com/ethereum/lean-sphincs'
export const BAOCHIP_URL = 'https://github.com/baochip/baochip-1x'
export const YOUTUBE_WATCH_URL = 'https://www.youtube.com/watch?v=oIQAIC3iI-w'
export const YOUTUBE_EMBED_URL = 'https://www.youtube.com/embed/oIQAIC3iI-w?rel=0'

export const MERMAID_TRUST_STACK = `flowchart LR
  L1["lean-sphincs<br/>Spec"]:::proved --> L2["Verity Signer<br/>Lean 4 (64 KB)"]:::proved
  L2 --> L3["lean-native + Sail<br/>RV32IMAC & PMP"]:::proved
  L3 -.-> L4["Bare-Metal HAL<br/>1,480 LOC C99/ASM"]:::audited
  L4 -.-> L5["Baochip-1x 22nm<br/>Open RTL + IRIS"]:::silicon

  classDef proved fill:#DCFCE7,stroke:#15803D,stroke-width:1.5px,color:#14532D
  classDef audited fill:#F1F5F9,stroke:#64748B,stroke-width:1.5px,color:#1E293B
  classDef silicon fill:#FEF3C7,stroke:#D97706,stroke-width:1.5px,color:#78350F`

export function renderMarkdown(): string {
  const lines: string[] = [
    '# Verity Signer',
    '',
    `The challenge was to remove everything I would normally have to trust in a hardware wallet and see what is left. The pitch is that anyone can buy an open, physically inspectable chip ([Baochip-1x](${BAOCHIP_URL}) on the Dabao board, inspectable through the backside under infrared light via [IRIS](https://www.bunniestudios.com/blog/2023/infra-red-in-situ-iris-inspection-of-silicon/)), wire his own button and screen, flash [\`verity-signer\`](${VERITY_SIGNER_URL}) with no OS, and review a formal proof that his key cannot be exfiltrated and that a signature only exists if he presses confirm.`,
    '',
    `Demo video: ${YOUTUBE_WATCH_URL}`,
    '',
    `The keygen, the post-quantum signer, the protocol state machine, and the two-slot power-loss journal are proven in Lean 4 to implement the official [\`ethereum/lean-sphincs\`](${LEAN_SPHINCS_URL}) specification and not to leak the secret (after any run, every byte of the \`64 KB\` working buffer is wiped except for a valid signature when approved by the user).`,
    '',
    '```mermaid',
    MERMAID_TRUST_STACK,
    '```',
    '',
    `The cool thing is that this formal verification doesn't use a separate model of the firmware that has to be trusted. Instead, the certified Lean 4 compiles through a custom backend ([\`lean-native\`](${LEAN_NATIVE_URL}), in a separate repo that is part of my submission for this hackathon) down to freestanding \`RV32IMAC\` (fixed buffers, no heap, no runtime, no OS). On top of that, machine-level proofs check lowered instructions and memory isolation (\`PMP\`/\`PMA\`) directly against the official RISC-V \`Sail\` model. The remaining non-proven glue is a tiny bare-metal HAL handling reset/trap startup, polling USB CDC, \`PC13\`, ReRAM, and the \`OneWayCounter\`: \`1,480\` lines of C99 and RV32 assembly (plus \`109\` lines of headers), which can be reviewed by a human.`,
    '',
    "It is also fast, because signing runs on Baochip-1x's hardware `Keccak-f[1600]` engine (SCE), which took signing from `~7 minutes` (`427.6 s` in software on the `350 MHz` RISC-V CPU) down to `11.5 s`, and **`5.84 seconds`** once we kept the sponge templates resident in the accelerator's registers.",
    '',
    `Signing requires a physical press on \`SW2\` (\`PC13\`), which also air-gaps USB while the chip signs and wipes RAM. Every signature consumes a ticket from a strictly monotonic \`340,000\`-signature budget stored in the ReRAM journal plus \`34\` hardware one-way counters (the theorems are inspectable in [\`Spec/\`](${VERITY_SIGNER_URL}/tree/main/Spec)), so a power cut or a replayed host can't buy you a second signature. In theory we would also want to prove what is displayed on screen, but I didn't receive my connector to wire it to my refurbished Ledger Flex in time, so this is what I will build next when AliExpress delivers it.`,
    '',
    '## Inference spent',
    '',
    `Across [\`verity-signer\`](${VERITY_SIGNER_URL}) and [\`lean-native\`](${LEAN_NATIVE_URL}) over four days (\`Dec 12-15, 2026\`), \`${CAMPAIGN_SUMMARY.sessions}\` agent sessions processed **\`2.35 billion\` tokens** on \`dgx-spark\` (\`${CAMPAIGN_SUMMARY.cacheHitPct}%\` cached prefix reads, \`${CAMPAIGN_SUMMARY.uncachedM.toFixed(1)}M\` new input, \`${CAMPAIGN_SUMMARY.outputM.toFixed(2)}M\` output). **\`87%\` (\`2.05B\`)** went into formal proofs (\`lean-native\` RV32, \`lean-sphincs\`, and RISC-V \`Sail\`) and \`6.6%\` into adversarial reviews, while **\`1.9%\` (\`45.4M\`)** was enough to write and optimize the bare-metal HAL and \`5.84 s\` Keccak driver.`,
    '',
    '| Task | Turns | Total | Share |',
    '|---|---:|---:|---:|',
    ...TASK_ROWS.map(
      (t) =>
        `| **${t.name}** | ${t.turns.toLocaleString()} | **${t.totalM.toFixed(1)}M** | ${t.sharePct.toFixed(1)}% |`
    ),
    '',
    '| Model | Turns | Total | Share |',
    '|---|---:|---:|---:|',
    ...MODEL_ROWS.map(
      (m) =>
        `| **${m.name}** | ${m.turns.toLocaleString()} | **${m.totalM.toFixed(1)}M** | ${m.sharePct.toFixed(1)}% |`
    ),
    ''
  ]
  return lines.join('\n')
}
