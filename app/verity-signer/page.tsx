import type { Metadata } from 'next'
import TrustStackDiagram from './TrustStackDiagram'
import VerityOrbResources from './VerityOrbResources'
import {
  BAOCHIP_URL,
  LEAN_NATIVE_URL,
  LEAN_SPHINCS_URL,
  PAGE_TITLE,
  VERITY_SIGNER_URL
} from './data'
import { CAMPAIGN_SUMMARY } from './resourcesData'
import './verity-signer.css'

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description:
    'Formally verified post-quantum Ethereum hardware signer on open 22nm Baochip-1x silicon, compiled from Lean 4 to freestanding RV32IMAC via lean-native and checked against RISC-V Sail.',
  alternates: {
    canonical: 'https://share.thomas.md/verity-signer',
    types: {
      'text/markdown': 'https://share.thomas.md/verity-signer.md'
    }
  },
  robots: { index: false },
  openGraph: {
    title: PAGE_TITLE,
    description:
      'Removing everything you normally have to trust in a hardware wallet: open 22nm silicon, a tiny bare-metal HAL, and Lean 4 + RISC-V Sail proofs.',
    url: 'https://share.thomas.md/verity-signer',
    type: 'article'
  }
}

export default function VeritySignerPage() {
  return (
    <article className="is-posts vs-article">
      <h1 className="title-display">Verity Signer</h1>
      <div className="report-subtitle">
        December 15, 2026 ·{' '}
        <a href={VERITY_SIGNER_URL} target="_blank" rel="noopener noreferrer">
          Th0rgal/verity-signer
        </a>{' '}
        ·{' '}
        <a href={LEAN_NATIVE_URL} target="_blank" rel="noopener noreferrer">
          Th0rgal/lean-native
        </a>{' '}
        ·{' '}
        <a href="/verity-signer.md">Markdown</a>
      </div>

      <p>
        The challenge was to try to remove everything I would normally have to trust in a hardware
        wallet and see what is left. The pitch is that anyone can buy an open, physically
        inspectable chip, wire his own button and screen, flash this firmware with no OS, and
        review a formal proof that his key cannot be exfiltrated and that a signature only exists
        if he presses confirm.
      </p>

      <div className="stats-grid not-prose">
        <div className="stat-card">
          <div className="stat-value">5.84 s</div>
          <div className="stat-label">Physical KAX62A sign</div>
          <div className="stat-sub">73.2x vs. 427.6 s software RV32</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">0 sorry</div>
          <div className="stat-label">Lean 4 + RISC-V Sail</div>
          <div className="stat-sub">0 Classical.choice · 0 heap · 0 OS</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">1,480 LOC</div>
          <div className="stat-label">Bare-metal C99 + ASM HAL</div>
          <div className="stat-sub">+109 LOC headers (+545 sce_fast)</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">2.35B tok</div>
          <div className="stat-label">87.2% spent on proofs</div>
          <div className="stat-sub">175 sessions · 7 models · 4 days</div>
        </div>
      </div>

      <p>
        I built{' '}
        <a href={VERITY_SIGNER_URL} target="_blank" rel="noopener noreferrer">
          <code>verity-signer</code>
        </a>{' '}
        for the{' '}
        <a
          href="https://crossbar-inc.com/pages/dabao-hackathon"
          target="_blank"
          rel="noopener noreferrer"
        >
          Dabao Open Hardware Hackathon
        </a>{' '}
        on the{' '}
        <a href={BAOCHIP_URL} target="_blank" rel="noopener noreferrer">
          Baochip-1x
        </a>{' '}
        (<code>22nm</code> open-architecture silicon whose physical die layout can be inspected
        non-destructively through the exposed backside of the package under short-wave infrared
        light via{' '}
        <a
          href="https://www.bunniestudios.com/blog/2023/infra-red-in-situ-iris-inspection-of-silicon/"
          target="_blank"
          rel="noopener noreferrer"
        >
          IRIS
        </a>
        ).
      </p>

      <p>
        The keygen, the post-quantum signer (<code>5,646</code>-byte signatures), the protocol
        state machine, and the two-slot power-loss journal are proven in Lean 4 to implement the
        correct algorithm (directly against the official{' '}
        <a href={LEAN_SPHINCS_URL} target="_blank" rel="noopener noreferrer">
          <code>ethereum/lean-sphincs</code>
        </a>{' '}
        specification, with <code>0 sorry</code> and <code>0 Classical.choice</code>) and not to
        leak the secret: after any run, every byte of the <code>64 KB</code> working buffer is
        proven to be zeroed except for a valid signature derived from the secret when approved by
        the user (<code>entire_arena</code>, <code>no_residue</code>, and{' '}
        <code>noninterference</code>).
      </p>

      <TrustStackDiagram />

      <p>
        The cool thing is that this formal verification doesn&apos;t use a model of the firmware
        that has to be trusted. Instead, the certified Lean 4 code compiles directly through a
        custom backend (
        <a href={LEAN_NATIVE_URL} target="_blank" rel="noopener noreferrer">
          <code>lean-native</code>
        </a>
        ), formally proven and translation-validated to preserve semantics down to freestanding{' '}
        <code>RV32IMAC</code> (fixed buffers, no heap, no runtime, no OS). The backend for this
        compiler is in a separate repo, and it is part of my submission for this hackathon. On top
        of that, machine-level proofs check lowered instructions (including compressed{' '}
        <code>RV32C</code> ops, refusal/release memory wipes, and the <code>495,390</code>-step
        randomizer <code>Keccak-256</code> execution) and memory isolation (<code>PMP</code>/
        <code>PMA</code>) directly against the official RISC-V <code>Sail</code> model.
        <sup>
          <a href="#fn1">[1]</a>
        </sup>
      </p>

      <p>
        The non-proven remaining glue is a tiny bare-metal HAL handling reset/trap startup, polling
        USB CDC, <code>PC13</code>, ReRAM, and the <code>OneWayCounter</code> peripheral. This is{' '}
        <code>1,480</code> lines of C99 and RV32 assembly plus <code>109</code> lines of headers in
        the minimal hardware build (<code>1,334</code> lines outside the <code>146</code>-line
        Keccak MMIO wrapper, or <code>2,025</code> lines plus <code>195</code> lines of headers
        when linking the resident-state Keccak templates, which are themselves proven equivalent to
        software Keccak in Lean), small enough to be reviewed by a human.
      </p>

      <p>
        It is also very fast, because signing runs on Baochip-1x&apos;s hardware{' '}
        <code>Keccak-f[1600]</code> engine (<code>combohash</code> in the SCE), which took physical
        signing from <code>427.6 seconds</code> (<code>~7.1 minutes</code> in pure software on the
        chip&apos;s <code>350 MHz</code> VexRiscv <code>RV32IMAC</code> CPU) down to{' '}
        <code>11.53 seconds</code>, and then <strong>5.84 seconds</strong> (<code>73.2x</code>{' '}
        faster, producing the exact same signature byte for byte) once we kept the{' '}
        <code>WOTS+</code>, <code>FORS</code>, and counter-grinding sponge templates resident
        inside the accelerator&apos;s registers instead of copying <code>200</code>-byte states
        back and forth over MMIO. Restoring and integrity-checking the <code>37 KB</code> top
        Merkle tree from on-chip ReRAM takes <code>25.3 ms</code>.
      </p>

      <div className="vs-speed-card not-prose" role="img" aria-label="Baochip KAX62A physical signing latency: 427.61s software RV32, 11.53s per-call SCE, 5.84s resident-state SCE">
        <div className="vs-speed-head">
          <span>
            <strong>Measured signing latency on physical Baochip KAX62A</strong> (82,164 Keccak-f[1600] permutations)
          </span>
          <span>5,646 B signature · byte-identical</span>
        </div>
        <div className="vs-speed-row">
          <span className="vs-speed-lbl">Software RV32IMAC (350 MHz CPU)</span>
          <span className="vs-speed-track">
            <span
              className="vs-speed-fill"
              style={{ width: '100%', background: 'color-mix(in srgb, var(--ink-muted) 32%, transparent)' }}
            />
          </span>
          <span className="vs-speed-val">427.61 s (1.0x)</span>
        </div>
        <div className="vs-speed-row">
          <span className="vs-speed-lbl">Hardware SCE (per-call state copy)</span>
          <span className="vs-speed-track">
            <span className="vs-speed-fill" style={{ width: '2.7%', minWidth: 6, background: '#2f83bf' }} />
          </span>
          <span className="vs-speed-val">11.53 s (37.1x)</span>
        </div>
        <div className="vs-speed-row">
          <span className="vs-speed-lbl is-fast">Hardware SCE (resident templates)</span>
          <span className="vs-speed-track">
            <span className="vs-speed-fill" style={{ width: '1.37%', minWidth: 4, background: '#1d9a78' }} />
          </span>
          <span className="vs-speed-val">
            <strong>5.84 s (73.2x)</strong>
          </span>
        </div>
      </div>

      <p>
        Signing requires a physical press on <code>SW2</code> (<code>PC13</code>), which also
        switches the board&apos;s hardware USB mux so the USB data lines are physically air-gapped
        while the chip signs and wipes RAM. Every signature attempt consumes a ticket from a
        strictly monotonic <code>340,000</code>-signature budget stored in the two-slot ReRAM
        journal paired in lockstep with <code>34</code> hardware one-way counters (the theorems{' '}
        <code>signed_only</code>, <code>lifetime_limit</code>, and <code>torn_write</code> are
        inspectable in{' '}
        <a href={`${VERITY_SIGNER_URL}/tree/main/Spec`} target="_blank" rel="noopener noreferrer">
          <code>Spec/</code>
        </a>
        ), so a power cut mid-write or a replayed host can&apos;t buy you a second signature. In
        theory we would also want to prove what is displayed on screen, but I didn&apos;t receive
        my connector to wire it to my refurbished Ledger Flex in time, so this is what I will build
        next when AliExpress delivers it.
      </p>

      <h2 className="section-heading">Inference spent</h2>

      <p>
        In{' '}
        <a
          href="https://thomas.md/posts/intelligence-refining-companies"
          target="_blank"
          rel="noopener noreferrer"
        >
          Intelligence Refining Companies
        </a>
        , I used embedded wallet firmware in Lean 4 as the short-term example of turning raw tokens
        into certified binaries and reusable compiler proofs. Across both{' '}
        <a href={VERITY_SIGNER_URL} target="_blank" rel="noopener noreferrer">
          <code>verity-signer</code>
        </a>{' '}
        and the{' '}
        <a href={LEAN_NATIVE_URL} target="_blank" rel="noopener noreferrer">
          <code>lean-native</code>
        </a>{' '}
        <code>RV32IMAC</code> / <code>Sail</code> backend over four days (<code>Dec 12</code> to{' '}
        <code>Dec 15, 2026</code>), <code>{CAMPAIGN_SUMMARY.sessions}</code> agent sessions ran{' '}
        <code>{CAMPAIGN_SUMMARY.turns.toLocaleString()}</code> inference turns on{' '}
        <code>dgx-spark</code> and processed <strong>2.35 billion tokens</strong> (
        <code>{CAMPAIGN_SUMMARY.cachedM.toFixed(0)}M</code> cached prefix reads at a{' '}
        <code>{CAMPAIGN_SUMMARY.cacheHitPct}%</code> hit rate,{' '}
        <code>{CAMPAIGN_SUMMARY.uncachedM.toFixed(1)}M</code> new uncached input tokens, and{' '}
        <code>{CAMPAIGN_SUMMARY.outputM.toFixed(2)}M</code> output and reasoning tokens).
        <sup>
          <a href="#fn2">[2]</a>
        </sup>
      </p>

      <p>
        Two ratios summarize the run: <strong>87.0% of all tokens (2.05B)</strong> went into formal
        proofs across <code>lean-native</code> RV32 lowering and ELF validation (
        <code>1,033.4M</code>), <code>lean-sphincs</code> protocol and memory-wipe theorems (
        <code>576.4M</code>), and official RISC-V <code>Sail</code> refinement (<code>435.9M</code>
        ), plus <code>6.6%</code> (<code>154.0M</code>) for dual-family adversarial reviews;{' '}
        <strong>1.9% (45.4M tokens)</strong> was enough to write and optimize the bare-metal C99 /
        RV32 assembly HAL and the <code>5.84 s</code> resident-state SCE driver.
      </p>

      <VerityOrbResources />

      <p>
        Each model pool had a specific job: <code>GPT-6.3</code> and <code>6.2 Astra</code> (
        <code>1.54B</code> tokens combined) drove the long Lean 4 proof and ELF validation sweeps,{' '}
        <code>Gemini 4 Carbon</code> (<code>342.9M</code>) designed minimal theorem interfaces,
        eliminated <code>Classical.choice</code> from proof cones, and ran exact-commit adversarial
        audits, <code>Gemini 4 Neon</code> (<code>313.2M</code>) and <code>Hydrogen</code> (
        <code>136.8M</code>) executed parallel <code>Sail</code> <code>RV32IMAC</code>, degree-2{' '}
        <code>GF(2)</code> ANF Keccak permutation, and <code>sce_fast</code> implementation waves,
        and <code>MiniMax-M4</code> (<code>12.0M</code>) provided an independent second-family
        security review.
      </p>

      <section className="vs-footnotes" aria-label="Notes">
        <p id="fn1">
          <strong>[1]</strong> On the linked binary, admission/refusal (<code>decision</code>),
          full-arena post-sign zeroization (<code>sealReply</code>), and the end-to-end{' '}
          <code>495,390</code>-step randomizer <code>Keccak-256</code> execution (including the
          compiled 24-round permutation) are closed end-to-end against unified <code>Sail</code>{' '}
          <code>RV32IMAC</code>; extending continuous combined-ELF <code>Sail</code> composition
          across the remaining <code>WOTS+</code> and <code>FORS</code> loops on the
          hardware-linked <code>sce_fast</code> image is the next compiler milestone.
        </p>
        <p id="fn2">
          <strong>[2]</strong> Telemetry is aggregated directly from local <code>Codex</code>,{' '}
          <code>Antigravity</code>, <code>OpenCode</code>, and <code>Pi</code> harness logs on{' '}
          <code>dgx-spark</code> for the <code>Dec 12-15, 2026</code> <code>verity-signer</code>{' '}
          and <code>lean-native</code> <code>RV32IMAC</code>/<code>Sail</code> sessions (
          <code>{CAMPAIGN_SUMMARY.totalTokens.toLocaleString()}</code> total tokens), excluding
          unrelated workloads running on the same host.
        </p>
      </section>
    </article>
  )
}
