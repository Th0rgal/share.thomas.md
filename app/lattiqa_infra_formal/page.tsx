import type { Metadata } from 'next'
import LeanCodeBlock from './LeanCodeBlock'
import ZoomableMermaid from './ZoomableMermaid'
import {
  ARCHITECTURE_OVERVIEW_MERMAID,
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
        code={`def ReachesProdDeploy (sys : InfraSystem) (actors : Coalition) : Prop :=
  ∃ c ∈ sys.prodClusters, Reachable sys actors (.prodCluster c)

-- 1A : un acteur seul ne peut pas déployer en prod
def Inv1A_NoSingleUserProdDeploy (sys : InfraSystem) : Prop :=
  ∀ u : ActorId, ¬ ReachesProdDeploy sys [u]

-- 1B : k opérateurs distincts peuvent déployer sur tous les clusters de prod
def Inv1B_QuorumCanProdDeploy (sys : InfraSystem) (ops : Coalition) (k : Nat) : Prop :=
  sys.prodClusters ≠ [] ∧ ops.Nodup ∧ ops.length ≥ k ∧
  ∀ c ∈ sys.prodClusters, ∀ actors : Coalition,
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
        La preuve précédente vaut <em>à l&apos;instant t</em>. Les deux méta-spécifications dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Governance.lean`}>
          InfraSpec/Governance.lean
        </a>{' '}
        vérifient si les hypothèses peuvent être altérées ou se casser entre elles (en prenant en
        entrée une classification déclarative{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Assumptions.lean#L44-L82`}>
          <code>Lattiqa/Assumptions.lean</code>
        </a>{' '}
        qui sépare artefacts modifiables et racines externes, auditée humainement) :
      </p>

      <LeanCodeBlock
        title="InfraSpec/Governance.lean (les 2 méta-spécifications formelles)"
        href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Governance.lean#L21-L82`}
        code={`-- Méta-spec 2A (Inv2) : aucun acteur seul ne peut modifier un artefact qui soutient une hypothèse
def Inv2_NoSingleUserTcbMutation (sys : InfraSystem) (reg : TcbRegistry) : Prop :=
  ∀ a ∈ reg, ∀ u : ActorId, ¬ Reachable sys [u] (.tcb a.id)

-- Méta-spec 2B (Dominance) : modifier un artefact a est au moins aussi difficile que ce qu'il protège (g)
-- (toute coalition qui atteint .tcb a.id atteignait déjà g)
def Dominated (sys : InfraSystem) (reg : TcbRegistry) : Prop :=
  ∀ a ∈ reg, ∀ g ∈ a.grants, ∀ actors : Coalition, Reachable sys actors (.tcb a.id) → Reachable sys actors g

-- Effet domino : sys.close reg ajoute les flèches de compromission (.tcb a.id → g) pour détecter
-- si modifier une hypothèse permet d'en casser d'autres jusqu'à la prod (inv1A_robust).`}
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

      <p>
        <strong>Constat de l&apos;agent (non prouvé) :</strong> <code>Inv2</code> échoue sur le
        modèle déclaratif (
        <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Assumptions.lean`}>Lattiqa/Assumptions.lean</a>
        ) : un admin GitHub seul modifie le <code>ruleset</code> de <code>main</code> → remplace{' '}
        <code>config/quorum-pubkeys.json</code> ou retire la vérif de{' '}
        <code>infra-apply-run.yml</code> → déploie en prod via OIDC. Pour passer la preuve en
        conditions réelles : exporter les vrais <code>rulesets</code>/admins dans{' '}
        <code>fixtures/gh-gates-current.json</code> et sortir la vérif 2/3 du contrôle d&apos;un
        admin GitHub unique (ex. broker AWS, ou <code>ruleset</code> sous Terraform 2/3 + compte
        Org Owner break-glass).
      </p>

      <ZoomableMermaid
        caption="Méta-données des hypothèses — rouge : point faible / impact · ambre : cascade · gris : racine externe"
        chart={GOVERNANCE_REPORT_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">6. Architecture du projet et réutilisation</h2>
      <p>
        <strong>Le projet en 6 briques :</strong>
      </p>
      <ul>
        <li>
          <strong>Socle commun (<code>InfraSpec/</code>) + CLI (<code>Main.lean</code>) :</strong>{' '}
          le cœur de preuve est agnostique (<code>Model</code>, <code>Invariants</code>,{' '}
          <code>Reachability</code>, <code>QuorumVerifier</code>, <code>Assumptions</code>,{' '}
          <code>Governance</code>, <code>TfLoader</code>, <code>GhLoader</code>). Les wrappers
          d&apos;export/rendu (<code>SnapshotExport</code>, <code>Visualize</code>,{' '}
          <code>DeliveryLoader</code>, <code>DiffTests</code>) et <code>Main.lean</code> (CLI{' '}
          <code>--emit-snapshot</code>/<code>--check-snapshot</code>, claims OIDC/IRSA) gardent
          encore des adaptations Lattiqa à paramétrer pour un autre projet.
        </li>
        <li>
          <strong>Sources déterministes vs déclaratif :</strong> les fixtures locales (
          <code>prod-plan-current.json</code>, <code>gh-gates-current.json</code>,{' '}
          <code>delivery-app-flow.json</code>) génèrent de façon déterministe{' '}
          <code>Lattiqa/LoadedSnapshot.lean</code> et <code>LOADED_MODEL_REVIEW.md</code>, vérifiés
          bit à bit par <code>--check-snapshot</code> (validation stricte sur la syntaxe IAM gérée ;
          types de ressources/policies managées inconnus ignorés, bloc <code>branches</code> non lu
          par <code>Main.lean</code> ; fidélité à l&apos;infra live couverte par{' '}
          <code>tfAndLoaderSound</code>). Les opérateurs, clusters, claims OIDC/IRSA, patch 2/3 (
          <code>Config.lean</code>, <code>Main.lean</code>) et droits de modification des artefacts
          (<code>Assumptions.lean</code>) sont déclaratifs.
        </li>
        <li>
          <strong>Invariants &amp; preuves du modèle :</strong> sur le snapshot{' '}
          <strong>actuel</strong> (<code>loadedDeployFlowCurrent</code>), <code>Inv1A</code> est{' '}
          <strong>réfuté</strong> (<code>b0l0k</code> seul déploie). Sur la{' '}
          <strong>cible patchée 2/3</strong> (<code>loadedDeployFlowTarget</code>),{' '}
          <code>Inv1A</code> (sûreté) et <code>Inv1B</code> (vivacité sur les 3 clusters) sont
          prouvés inconditionnellement sur le modèle dans <code>Lattiqa/Proofs.lean</code>, avec 6
          mutants (<code>Lattiqa/Mutants.lean</code>) — plus <code>Inv1A</code> et un témoin 2/3 sur
          le flux applicatif (<code>loadedAppFlowTarget</code>).
        </li>
        <li>
          <strong>Hypothèses &amp; corollaire réel :</strong> 7 prémisses non prouvées (
          <code>DeploymentFlowTrust</code>, indexées par <code>TrustLeaf</code>) qui conditionnent
          uniquement le corollaire de sûreté réelle <code>loaded_deployFlow_target_realWorld_safe</code>{' '}
          (couvrant <code>Inv1A</code>, pas <code>Inv1B</code>).
        </li>
        <li>
          <strong>Registre de gouvernance &amp; méta-invariants :</strong> chaque{' '}
          <code>TrustLeaf</code> est associée par fonction totale à une fiche{' '}
          <code>Assumption</code> (catégorie déclarative <code>managedArtifact</code> /{' '}
          <code>temporaryGap</code> / <code>externalRoot</code>, écrivains, impact si muté).{' '}
          <code>Inv2</code> (prouvé sur la cible déclarative, avec <code>inv1A_robust</code>)
          interdit à un utilisateur seul d&apos;atteindre un artefact <code>.tcb</code> ;{' '}
          <code>Dominated</code> (« au moins aussi dur » toute coalition) est défini dans{' '}
          <code>Governance.lean</code> mais non instancié pour Lattiqa. <code>sys.close</code>{' '}
          ajoute les conséquences de compromission déclarées pour explorer les cascades.
        </li>
        <li>
          <strong>Méta-résultat (modèle déclaratif) :</strong> avec un bypass admin 1/1 (
          <code>Lattiqa/Assumptions.lean</code>), <code>Inv1A</code> statique passe mais{' '}
          <code>Inv2</code> échoue, et <code>sys.close</code> établit l&apos;existence d&apos;un
          chemin jusqu&apos;à la prod (<code>govBypass_closure_violates_1A</code>, visualisé dans{' '}
          <code>diagrams/governance-bypass.mmd</code>). Sur la cible durcie (ruleset sous Terraform
          2/3), <code>Inv2</code> passe.
        </li>
      </ul>

      <ZoomableMermaid
        caption="Vue d'ensemble — gris : entrées · bleu : chargement · vert : specs & preuves · indigo : hypothèses · ambre : méta-specs · rouge : méta-audit en échec"
        chart={ARCHITECTURE_OVERVIEW_MERMAID}
      />

      <p>
        <strong>Reconstruire ça sur un autre système (4 étapes) :</strong> ce socle s&apos;applique
        directement à une stack <strong>Terraform + GitHub Actions + AWS/EKS</strong> ; pour
        d&apos;autres stacks, cibles ou attaquants (GitLab, BDD, secrets, repo compromis), il faut
        étendre <code>Principal</code>, <code>Guard</code>, les loaders et le bundle
        d&apos;hypothèses, et paramétrer <code>SnapshotExport</code>, <code>Visualize</code> et{' '}
        <code>Main.lean</code>.
      </p>
      <ol>
        <li>
          <strong>Exporter les données (JSON) :</strong> état d&apos;infra (
          <code>terraform show -json</code>), portes CI/déploiement, et — dès qu&apos;exportables —
          rulesets/admins Git et policies cloud (SCP/Cedar).
        </li>
        <li>
          <strong>Formaliser le threat model (1 page) :</strong> cibles critiques, modèle
          d&apos;attaquant (ex. 1 utilisateur seul) et coalition légitime (ex. 2/3).
        </li>
        <li>
          <strong>Instancier le dossier projet :</strong> brancher les loaders vers{' '}
          <code>InfraSystem</code> + <code>--check-snapshot</code>, écrire les preuves de coupe (
          <code>Inv1A</code>/<code>Inv1B</code>) et les mutants, puis définir les hypothèses (
          <code>TrustLeaf</code>) et leur registre (<code>TrustLeaf → Assumption</code>).
        </li>
        <li>
          <strong>Exécuter la vérification en CI :</strong> <code>lake build</code> (ou{' '}
          <code>turbo-lean ci-verify</code>) + <code>&lt;binaire&gt; --check-snapshot</code> pour
          les preuves (dont <code>Inv2</code> via une zone de coupe fournie), et{' '}
          <code>--emit-snapshot</code> pour régénérer les graphes et repérer les maillons faibles
          par recherche bornée (<code>classifyTcb</code>).
        </li>
      </ol>
    </article>
  )
}
