import type { Metadata } from 'next'
import LeanCodeBlock from './LeanCodeBlock'
import ZoomableMermaid from './ZoomableMermaid'
import {
  ASSUMPTIONS_TREE_MERMAID,
  COMMIT,
  DEPLOY_FLOW_MERMAID,
  GOVERNANCE_REPORT_MERMAID,
  REPO_URL,
  TITLE,
} from './content'

export const metadata: Metadata = {
  title: TITLE,
  description:
    "Vérification en Lean 4 du déploiement Terraform Lattiqa : import Terraform, snapshot, signatures 2/3 dans infra-apply.yml, hypothèses et preuves.",
  alternates: {
    canonical: 'https://share.thomas.md/lattiqa_infra_formal',
  },
  robots: { index: false },
}

export default function LattiqaInfraFormalPage() {
  return (
    <article className="is-posts">
      <h1 className="title-display">{TITLE}</h1>
      <div className="report-subtitle">
        <a href={`${REPO_URL}/tree/${COMMIT}`}>Th0rgal/lattiqa-infra-formal@{COMMIT}</a>
        {' · '}74 théorèmes vérifiés (turbo-lean) · 0 sorry ·{' '}
        <a href="/lattiqa_infra_formal.md">.md</a>
      </div>

      <p>
        Dans <code>Lattiqa/lattiqa-infra</code>, le <strong>déploiement Terraform</strong>{' '}
        (<code>infra-plan.yml</code> puis <code>infra-apply.yml</code> sur GitHub Actions, sans
        ArgoCD) est distinct du <strong>déploiement client</strong> (<code>lattiqa-delivery</code>{' '}
        avec Kargo et ArgoCD). On vérifie ici deux règles sur le déploiement Terraform des 3
        clusters de prod (<code>lattiqa-tools</code>, <code>lattiqa-prod-eu</code>,{' '}
        <code>lattiqa-prod-us</code>) :
      </p>
      <ul>
        <li>
          <strong>Règle 1A :</strong> un utilisateur GitHub seul ne peut pas déployer en prod.
        </li>
        <li>
          <strong>Règle 1B :</strong> 2 opérateurs sur 3 (<code>alice</code>, <code>bob</code>,{' '}
          <code>carol</code>) peuvent déployer sur les 3 clusters.
        </li>
      </ul>

      <p>
        <strong>Flow concret des signatures (A, B, C) :</strong>
      </p>
      <ul>
        <li>
          <strong>Plan :</strong> la GitHub Action <code>infra-plan.yml</code> (workflow « Infra ·
          Plan ») génère le plan Terraform et son reçu <code>plan.json</code> (<code>stack</code>,{' '}
          <code>revision</code>, <code>runId</code>, <code>planSha256</code>) : signer ce reçu lie
          l&apos;approbation au diff AWS exact et empêche le rejeu.
        </li>
        <li>
          <strong>Signature (2/3) :</strong> 2 opérateurs parmi <code>alice</code>, <code>bob</code>,{' '}
          <code>carol</code> signent localement ce reçu via{' '}
          <code>ssh-keygen -Y sign -n lattiqa-tfplan</code>.
        </li>
        <li>
          <strong>Apply :</strong> un opérateur lance la GitHub Action <code>infra-apply.yml</code>{' '}
          (via <code>workflow_dispatch</code>) avec <code>sig_1</code> et <code>sig_2</code> ; le
          workflow exécute{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/QuorumVerifier.lean`}>
            InfraSpec/QuorumVerifier.lean
          </a>{' '}
          (clés publiques dans <code>config/quorum-pubkeys.json</code> sur <code>main</code>) avant
          d&apos;assumer le rôle AWS via OIDC.
        </li>
      </ul>

      <hr className="qr-divider" />

      <h2 className="section-heading">1. Construction du modèle</h2>
      <p>
        Le dépôt sépare la librairie réutilisable{' '}
        <a href={`${REPO_URL}/tree/${COMMIT}/InfraSpec`}>
          <code>InfraSpec/</code>
        </a>{' '}
        (moteur générique{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Model.lean`}>Model.lean</a>, 129 lignes,
        loaders et preuves de coupe) du threat model propre à Lattiqa{' '}
        <a href={`${REPO_URL}/tree/${COMMIT}/Lattiqa`}>
          <code>Lattiqa/</code>
        </a>
        . Le graphe est assemblé depuis 3 sources :
      </p>
      <ol>
        <li>
          <strong>Terraform</strong> (<code>terraform show -json</code>) :{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Loaders/TfLoader.lean`}>TfLoader.lean</a>{' '}
          importe les rôles IAM, trusts OIDC, accès EKS et RoleBindings Kubernetes (bloque sur
          tout champ IAM non géré comme <code>NotResource</code> ou condition inconnue).
        </li>
        <li>
          <strong>GitHub</strong> (<code>gh-gates-current.json</code>) :{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Loaders/GhLoader.lean`}>GhLoader.lean</a>{' '}
          importe qui peut lancer <code>infra-apply-run.yml</code> (rafraîchi via{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/scripts/pull-sources.sh`}>pull-sources.sh</a>).
        </li>
        <li>
          <strong>Patch cible 2/3</strong> (
          <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Config.lean`}>Lattiqa/Config.lean</a>
          ) : <code>applyDeployQuorumPatch</code> retire l&apos;accès 1/1 de <code>b0l0k</code> et
          insère la vérification des 2/3 signatures avant <code>infra-apply-run.yml</code>.
        </li>
      </ol>

      <LeanCodeBlock
        title="Lattiqa/Config.lean (sources importées + politique cible + patch)"
        href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Config.lean#L16-L72`}
        code={`-- 1. Fichiers JSON importés pour construire le modèle actuel (lattiqa-verify)
structure LattiqaSources where
  terraformShowJson : String := "fixtures/prod-plan-current.json"
  githubGatesJson   : String := "fixtures/gh-gates-current.json"
  deliveryAppJson   : String := "fixtures/delivery-app-flow.json"

-- 2. Clusters de prod et politique cible : 2 signatures sur 3 opérateurs
def prodClusters      : List String  := ["lattiqa-tools", "lattiqa-prod-eu", "lattiqa-prod-us"]
def selectedOperators : List String  := ["alice", "bob", "carol"]
def prodQuorumPolicy  : QuorumPolicy := { authorizedKeys := selectedOperators, threshold := 2 }

-- 3. Transformation du graphe importé (base) vers le graphe cible :
--    • removeEdge : retire l'accès direct 1/1 de b0l0k vers infra-apply-run.yml
--    • requireSigQuorum : insère gh-tfplan-quorum-verifier (2/3 signatures sur plan.json)
--      entre alice/bob/carol et infra-apply-run.yml
def applyDeployQuorumPatch (policy : QuorumPolicy) (base : InfraSystem) : InfraSystem :=
  base
    |>.removeEdge (.ghUser "b0l0k") infraApplyWf
    |>.requireSigQuorum policy tfPlanDigest ghQuorumVerifier infraApplyWf`}
      />

      <p>
        <strong>Comment tout est combiné :</strong>
      </p>
      <ul>
        <li>
          <a href={`${REPO_URL}/blob/${COMMIT}/Main.lean`}>Main.lean</a> lit les sources et clusters
          dans <code>Lattiqa/Config.lean</code>, lance <code>TfLoader</code> et{' '}
          <code>GhLoader</code>, et génère{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/LoadedSnapshot.lean`}>
            Lattiqa/LoadedSnapshot.lean
          </a>{' '}
          (vue tableau :{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md`}>LOADED_MODEL_REVIEW.md</a>).
        </li>
        <li>
          Dans ce snapshot, <code>loadedDeployFlowTarget</code> applique{' '}
          <code>applyDeployQuorumPatch</code> au graphe chargé.
        </li>
        <li>
          <code>turbo-lean build</code> compile <code>lattiqa-verify</code> et{' '}
          <code>--check-snapshot</code> vérifie en CI qu&apos;il n&apos;y a aucune dérive entre les
          JSON et le code Lean.
        </li>
      </ul>

      <ZoomableMermaid
        caption="Modèle chargé — Déploiement Terraform"
        legend="barrière 2/3 obligatoire"
        chart={DEPLOY_FLOW_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">2. Spécification cible</h2>
      <p>
        Les deux règles dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Invariants.lean`}>InfraSpec/Invariants.lean</a>{' '}
        (21 lignes) :
      </p>

      <LeanCodeBlock
        title="InfraSpec/Invariants.lean"
        href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Invariants.lean`}
        code={`def ReachesProdDeploy (sys : InfraSystem) (actors : List String) : Prop :=
  ∃ c ∈ sys.prodClusters, Reachable sys actors (.prodCluster c)

-- 1A : un utilisateur seul ne peut pas déployer en prod
def Inv1A_NoSingleUserProdDeploy (sys : InfraSystem) : Prop :=
  ∀ u : String, ¬ ReachesProdDeploy sys [u]

-- 1B : k opérateurs distincts peuvent déployer sur tous les clusters de prod
def Inv1B_QuorumCanProdDeploy (sys : InfraSystem) (ops : List String) (k : Nat) : Prop :=
  sys.prodClusters ≠ [] ∧ ops.Nodup ∧ ops.length ≥ k ∧
  ∀ c ∈ sys.prodClusters, ∀ actors : List String,
    (∀ u ∈ actors, u ∈ ops) → actors.Nodup → actors.length ≥ k →
    Reachable sys actors (.prodCluster c)`}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">3. Hypothèses (supposées vraies à un instant t)</h2>
      <p>
        La preuve de <code>Inv1A</code> est de la forme{' '}
        <strong>
          « si ces 7 hypothèses sont vraies à l&apos;instant <em>t</em>, alors un utilisateur seul
          ne peut pas déployer en prod »
        </strong>
        . Ce sont des prémisses non prouvées (regroupées dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Assumptions.lean#L63-L165`}>
          DeploymentFlowTrust
        </a>
        ) qui relient le graphe Lean au monde réel, sans encore vérifier qui peut les modifier dans
        le temps :
      </p>

      <LeanCodeBlock
        title="InfraSpec/Assumptions.lean (définition formelle des 7 hypothèses de DeploymentFlowTrust)"
        href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Assumptions.lean#L16-L61`}
        code={`-- 1. CryptoTrust : aucune coalition ne forge une signature pour une clé qu'elle ne contrôle pas
sigUnforgeable :
  ∀ actors a, producedBy actors a →
    verifySig a.signer a.digest a.signature = true → ∃ u ∈ actors, controls u a.signer
pubKeysAuthentic :
  ∀ u k, controls u k → k = keyOf u

-- 2. GithubActionsTrust : infra-apply.yml exécute le vérificateur de quorum avant OIDC
ghActionsRunsSigVerifier :
  ∀ actors, ghActionGatedApply actors →
    ∃ atts, (∀ a ∈ atts, producedBy actors a) ∧
      verifySignatureQuorum verifySig policy tfPlanDigest atts = true

-- 3. AwsControlPlaneTrust : AWS applique IAM/EKS et pas de bypass Console/API direct
awsEnforcesIamAndRbac : ∀ actors, awsModelDeploy actors → ReachesProdDeploy sys actors
noAwsOutOfBandBypass  : ∀ u, ¬ awsConsoleOrApiBypass [u]   -- temporaire avant Cedar

-- 4. AppIsolationTrust : ArgoCD client ne peut pas modifier l'infra AWS/EKS
appCannotSubstituteInfra : ∀ u, ¬ appInfraSubstitution [u]

-- 5. ExtractorTrust : terraform show -json + TfLoader couvrent tous les accès prod
tfAndLoaderSound : ∀ actors, pipelineDeploy actors → awsModelDeploy actors`}
      />

      <ZoomableMermaid
        caption="Les 7 hypothèses supposées vraies à l'instant t (DeploymentFlowTrust)"
        chart={ASSUMPTIONS_TREE_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">4. La preuve en Lean 4 (justification de l&apos;agent)</h2>
      <p>
        La règle 1A porte sur tout utilisateur (<code>∀ u : String</code>), tout chemin de longueur
        arbitraire dans le graphe et toute tentative de rejouer sa propre signature (
        <code>sig_1 = sig_2</code>). La preuve repose sur trois points :
      </p>
      <ul>
        <li>
          <strong>Coupe par induction</strong> (
          <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Reachability.lean#L51-L76`}>
            inv1A_of_cutSet
          </a>
          ) : toute arête sortant de <code>preQuorumZone</code> vers la prod exige un garde{' '}
          <code>sigQuorum</code> de seuil &ge; 2, donc un acteur seul <code>[u]</code> ne peut
          jamais franchir la frontière.
        </li>
        <li>
          <strong>Déduplication</strong> (
          <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/QuorumVerifier.lean#L75-L98`}>
            verifySignatureQuorum_no_single_signer
          </a>
          ) : sous <code>sigUnforgeable</code> et <code>pubKeysAuthentic</code>, toutes les
          signatures d&apos;un même acteur portent la même clé ; après <code>eraseDups</code>, il y
          en a au plus 1 &lt; 2.
        </li>
        <li>
          <strong>Vivacité (1B) et mutants</strong> :{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Proofs.lean#L54-L68`}>
            loaded_deployFlow_target_satisfies_1B
          </a>{' '}
          prouve qu&apos;un duo distinct atteint les 3 clusters, et 6 mutants (
          <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Mutants.lean`}>Lattiqa/Mutants.lean</a>)
          vérifient que toute régression (OIDC affaibli, seuil 1/3 ou 3/3, accès{' '}
          <code>b0l0k</code>) casse la preuve.
        </li>
      </ul>

      <LeanCodeBlock
        title="InfraSpec/Reachability.lean & QuorumVerifier.lean (cœur de la preuve)"
        href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Reachability.lean#L51-L76`}
        code={`-- Étape 1 : induction sur tout chemin Reachable [u] p
-- Si toute flèche sortant de inPreQuorum exige un quorum ≥ 2, [u] ne sort jamais.
theorem inv1A_of_cutSet (inPreQuorum : Principal → Bool) (sys : InfraSystem)
    (hUser : ∀ u, inPreQuorum (.ghUser u) = true)
    (hProd : ∀ c ∈ sys.prodClusters, inPreQuorum (.prodCluster c) = false)
    (hCut  : cutSetOk inPreQuorum sys = true) :
    Inv1A_NoSingleUserProdDeploy sys := by
  intro u ⟨c, hc, hReach⟩
  have hStay : ∀ p, Reachable sys [u] p → inPreQuorum p = true := by
    intro p hp
    induction hp with
    | actor _ => exact hUser _
    | @step r hr _ hGuard ih =>
        cases hDst : inPreQuorum r.dst with
        | true  => rfl
        | false =>
            -- r franchit la frontière : hCut garantit un garde de seuil ≥ 2,
            -- qui renvoie toujours false pour un acteur unique [u] → contradiction.
            ...
  have hIn  := hStay (.prodCluster c) hReach
  have hOut := hProd c hc
  rw [hIn] at hOut; cases hOut

-- Étape 2 : même si [u] soumet N signatures, elles ont toutes la même clé k0 → eraseDups ≤ 1 < 2
theorem verifySignatureQuorum_no_single_signer
    (verifySig : PubKey → ArtifactDigest → String → Bool)
    (policy : QuorumPolicy) (digest : ArtifactDigest) (atts : List SignedAttestation)
    (k0 : PubKey) (hThresh : policy.threshold ≥ 2)
    (hOnlyK0 : ∀ a ∈ atts, verifySig a.signer a.digest a.signature = true → a.signer = k0) :
    verifySignatureQuorum verifySig policy digest atts = false := by
  ...
  have hLe := eraseDups_length_le_one_of_all_eq _ k0 hall
  omega

-- Application directe au snapshot Lattiqa + lien aux 7 hypothèses de DeploymentFlowTrust
theorem loaded_deployFlow_target_satisfies_1A :
    Inv1A_NoSingleUserProdDeploy loadedDeployFlowTarget :=
  inv1A_of_cutSet preQuorumZone loadedDeployFlowTarget
    (fun _ => rfl) (fun _ _ => rfl) (by decide)

theorem loaded_deployFlow_target_realWorld_safe
    (hTrust : DeploymentFlowTrust loadedDeployFlowTarget verifySig producedBy controls keyOf
                prodQuorumPolicy tfPlanDigest ghActionGatedApply pipelineDeploy
                awsModelDeploy awsConsoleOrApiBypass appInfraSubstitution) :
    ∀ u : String,
      ¬ (ghActionGatedApply [u] ∨ pipelineDeploy [u] ∨ awsConsoleOrApiBypass [u] ∨ appInfraSubstitution [u]) :=
  realWorld_deployment_safe hTrust (by decide) loaded_deployFlow_target_satisfies_1A`}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">5. Méta-spécifications : auditer les hypothèses (rapport de l&apos;agent — non prouvé)</h2>
      <p>
        La preuve précédente garantit la sécurité <em>à l&apos;instant t</em>, mais ne dit pas si
        les hypothèses elles-mêmes sont solides dans le temps. Les{' '}
        <strong>méta-spécifications</strong> (
        <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Governance.lean`}>
          InfraSpec/Governance.lean
        </a>
        ,{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Assumptions.lean`}>Lattiqa/Assumptions.lean</a>
        ) servent à auditer ces hypothèses elles-mêmes :
      </p>
      <ul>
        <li>
          <strong>Repérer les hypothèses qui se cassent entre elles :</strong> si un acteur seul
          peut modifier le support d&apos;une hypothèse (ex. le <code>ruleset</code> de{' '}
          <code>main</code>), cela invalide en cascade d&apos;autres hypothèses supposées vraies (
          <code>quorum-pubkeys.json</code>, <code>infra-apply-run.yml</code>, policies IAM).
        </li>
        <li>
          <strong>Vérifier que modifier une hypothèse est au moins aussi dur que ce qu&apos;elle protège</strong>{' '}
          (méta-invariants <code>Inv2</code> et <code>Dominated</code> : aucun utilisateur seul ne
          doit pouvoir altérer un artefact critique).
        </li>
      </ul>
      <p>
        <strong>En entrée (classification déclarative, hors preuve) :</strong> chaque hypothèse est
        rangée manuellement dans une <code>TrustCategory</code> — <code>managedArtifact</code>{' '}
        (modifiable via Git/API, vérifié par <code>Inv2</code>), <code>temporaryGap</code> (non
        encore importé, ex. Cedar / rulesets live) ou <code>externalRoot</code> (racine hors-bande,
        ex. Ed25519). Lean contrôle la cohérence interne (<code>rootsIrreducible</code>,{' '}
        <code>ungoverned = []</code>), mais ne peut pas prouver qu&apos;un fichier modifiable
        n&apos;a pas été classé à tort en <code>externalRoot</code> : cette frontière reste un audit
        humain.
      </p>

      <LeanCodeBlock
        title="InfraSpec/Governance.lean (les méta-spécifications formelles)"
        href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Governance.lean#L21-L82`}
        code={`-- Préordre « au moins aussi difficile » : toute coalition qui atteint a atteint déjà b
def AtLeastAsHard (sys : InfraSystem) (a b : Principal) : Prop :=
  ∀ actors : List String, Reachable sys actors a → Reachable sys actors b

-- Fermeture par effet domino : modifier un artefact a ouvre tout g ∈ a.grants
def InfraSystem.close (sys : InfraSystem) (reg : TcbRegistry) : InfraSystem :=
  { sys with rules := sys.rules ++ breachRules reg }

-- Méta-spec 2A (Inv2) : aucun utilisateur seul ne peut modifier un artefact qui soutient une hypothèse
def Inv2_NoSingleUserTcbMutation (sys : InfraSystem) (reg : TcbRegistry) : Prop :=
  ∀ a ∈ reg, ∀ u : String, ¬ Reachable sys [u] (.tcb a.id)

-- Méta-spec 2B (Dominance) : modifier un artefact est au moins aussi difficile que ce qu'il protège
def Dominated (sys : InfraSystem) (reg : TcbRegistry) : Prop :=
  ∀ a ∈ reg, ∀ g ∈ a.grants, AtLeastAsHard sys (.tcb a.id) g

-- Robustesse : si Inv1A et Inv2 tiennent, aucune chaîne de mutations par [u] n'atteint la prod
theorem inv1A_robust (sys : InfraSystem) (reg : TcbRegistry)
    (h1A : Inv1A_NoSingleUserProdDeploy sys) (h2 : Inv2_NoSingleUserTcbMutation sys reg) :
    ∀ u s, Evolves reg [u] sys s → ¬ ReachesProdDeploy s [u]`}
      />

      <div className="not-prose" style={{ overflowX: 'auto', margin: '1rem 0 1.5rem' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid currentColor', textAlign: 'left' }}>
              <th style={{ padding: '0.5rem 0.6rem' }}>Hypothèse</th>
              <th style={{ padding: '0.5rem 0.6rem' }}>Support réel</th>
              <th style={{ padding: '0.5rem 0.6rem' }}>Qui peut la modifier</th>
              <th style={{ padding: '0.5rem 0.6rem' }}>Verdict Lean (Inv2)</th>
            </tr>
          </thead>
          <tbody>
            <tr style={{ borderBottom: '1px solid rgba(128,128,128,0.2)' }}>
              <td style={{ padding: '0.5rem 0.6rem' }}><code>sigUnforgeable</code></td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Crypto Ed25519</td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Personne (hors-bande)</td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Racine externe</td>
            </tr>
            <tr style={{ borderBottom: '1px solid rgba(128,128,128,0.2)' }}>
              <td style={{ padding: '0.5rem 0.6rem' }}><code>ghActionsRunsSigVerifier</code></td>
              <td style={{ padding: '0.5rem 0.6rem' }}><code>infra-apply-run.yml</code> + ruleset <code>main</code></td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Admin seul 1/1 sur le ruleset <em>(modèle déclaratif)</em></td>
              <td style={{ padding: '0.5rem 0.6rem' }}><strong>Échec (cause racine)</strong></td>
            </tr>
            <tr style={{ borderBottom: '1px solid rgba(128,128,128,0.2)' }}>
              <td style={{ padding: '0.5rem 0.6rem' }}><code>pubKeysAuthentic</code></td>
              <td style={{ padding: '0.5rem 0.6rem' }}><code>config/quorum-pubkeys.json</code> + clés A/B/C</td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Commit <code>main</code> (2/3 PR)</td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Échec (cascade via <code>main</code>)</td>
            </tr>
            <tr style={{ borderBottom: '1px solid rgba(128,128,128,0.2)' }}>
              <td style={{ padding: '0.5rem 0.6rem' }}><code>awsEnforcesIamAndRbac</code></td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Trust policies IAM + noyau AWS</td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Terraform (<code>infra-apply-run.yml</code>)</td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Échec (cascade via <code>main</code>)</td>
            </tr>
            <tr style={{ borderBottom: '1px solid rgba(128,128,128,0.2)' }}>
              <td style={{ padding: '0.5rem 0.6rem' }}><code>noAwsOutOfBandBypass</code></td>
              <td style={{ padding: '0.5rem 0.6rem' }}>SCP / Cedar <em>(temporaire avant import)</em></td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Terraform (<code>infra-apply-run.yml</code>)</td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Échec (cascade via <code>main</code>)</td>
            </tr>
            <tr style={{ borderBottom: '1px solid rgba(128,128,128,0.2)' }}>
              <td style={{ padding: '0.5rem 0.6rem' }}><code>appCannotSubstituteInfra</code></td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Hook quorum ArgoCD (<code>lattiqa-tools</code>)</td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Terraform (<code>infra-apply-run.yml</code>)</td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Échec (cascade via <code>main</code>)</td>
            </tr>
            <tr>
              <td style={{ padding: '0.5rem 0.6rem' }}><code>tfAndLoaderSound</code></td>
              <td style={{ padding: '0.5rem 0.6rem' }}>CI <code>lattiqa-verify</code> &amp; fixtures</td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Commit <code>main</code> (2/3 PR)</td>
              <td style={{ padding: '0.5rem 0.6rem' }}>Échec (cascade via <code>main</code>)</td>
            </tr>
          </tbody>
        </table>
      </div>

      <LeanCodeBlock
        title="Lattiqa/Assumptions.lean (fonction totale TrustLeaf → Assumption, vérifiée au typage)"
        href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Assumptions.lean#L44-L82`}
        code={`-- Fonction totale : Lean refuse de compiler si une des 7 feuilles de TrustLeaf manque
def lattiqaAssumption (rulesetWriter : Rule) : TrustLeaf → Assumption
  | .sigUnforgeable =>
      { id := "sigUnforgeable", category := .externalRoot, support := "Crypto Ed25519" }
  | .ghActionsRunsSigVerifier =>
      { id := "ghActionsRunsSigVerifier", category := .managedArtifact, support := "infra-apply-run.yml + ruleset main",
        artifact := some "main-ruleset", modifiedBy := [rulesetWriter], breaks := [infraMainBranch] }
  | .pubKeysAuthentic =>
      { id := "pubKeysAuthentic", category := .managedArtifact, support := "config/quorum-pubkeys.json + clés A/B/C",
        artifact := some "quorum-pubkeys.json", modifiedBy := [commitOnMain "quorum-pubkeys.json"], breaks := [infraApplyWf] }
  | .awsEnforcesIamAndRbac =>
      { id := "awsEnforcesIamAndRbac", category := .managedArtifact, support := "Trust policies IAM + noyau AWS",
        artifact := some "iam-trust-apply", modifiedBy := [tfManages "iam-trust-apply"], breaks := prodApplyRoles }
  | .noAwsOutOfBandBypass =>
      { id := "noAwsOutOfBandBypass", category := .temporaryGap, support := "SCP / Cedar (temporaire avant import)",
        artifact := some "aws-cedar-scp", modifiedBy := [tfManages "aws-cedar-scp"], breaks := prodClusterNodes }
  | .appCannotSubstituteInfra =>
      { id := "appCannotSubstituteInfra", category := .managedArtifact, support := "Hook quorum ArgoCD (lattiqa-tools)",
        artifact := some "argocd-quorum-hook", modifiedBy := [tfManages "argocd-quorum-hook"], breaks := prodClusterNodes }
  | .tfAndLoaderSound =>
      { id := "tfAndLoaderSound", category := .managedArtifact, support := "CI lattiqa-verify & fixtures",
        artifact := some "lattiqa-verify-ci", modifiedBy := [commitOnMain "lattiqa-verify-ci"], breaks := [infraApplyWf] }

def lattiqaAssumptions (rulesetWriter : Rule) : List Assumption :=
  assumptionsFromMap TrustLeaf.all (lattiqaAssumption rulesetWriter)`}
      />

      <p>
        <strong>Constat de l&apos;agent (non prouvé) :</strong> <code>Inv2</code> échoue sur le
        modèle déclaratif — un admin GitHub seul modifie le <code>ruleset</code> de{' '}
        <code>main</code> → pousse sur <code>main</code> → remplace{' '}
        <code>config/quorum-pubkeys.json</code> ou retire la vérif de{' '}
        <code>infra-apply-run.yml</code> → obtient un token OIDC valide → déploie en prod (
        <code>govBypass_violates_inv2</code>, <code>govBypass_closure_violates_1A</code>). Pour
        faire passer la preuve en conditions réelles : exporter les vrais <code>rulesets</code> et
        admins dans <code>fixtures/gh-gates-current.json</code>, et sortir la vérification 2/3 du
        contrôle d&apos;un admin GitHub unique (ex. broker AWS, ou <code>ruleset</code> sous
        Terraform 2/3 + compte Org Owner break-glass). Le tableau ci-dessus et les graphes sont
        générés directement depuis <code>lattiqaAssumption</code> (vérifiés par{' '}
        <code>--check-snapshot</code> dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md`}>LOADED_MODEL_REVIEW.md</a>).
      </p>

      <ZoomableMermaid
        caption="Méta-données des hypothèses — rouge : point faible / impact · ambre : cascade · gris : racine externe"
        chart={GOVERNANCE_REPORT_MERMAID}
      />
    </article>
  )
}
