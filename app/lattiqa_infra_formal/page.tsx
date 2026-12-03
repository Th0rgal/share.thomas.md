import type { Metadata } from 'next'
import LeanCodeBlock from './LeanCodeBlock'
import ZoomableMermaid from './ZoomableMermaid'
import {
  ASSUMPTIONS_TREE_MERMAID,
  COMMIT,
  DEPLOY_FLOW_MERMAID,
  GOVERNANCE_BYPASS_MERMAID,
  GOVERNANCE_TARGET_MERMAID,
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
        {' · '}71 théorèmes vérifiés (turbo-lean) · 0 sorry ·{' '}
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
        <strong>Comment tout est combiné :</strong>{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/Main.lean`}>Main.lean</a> lit{' '}
        <code>lattiqaSources</code> et <code>prodClusters</code> depuis{' '}
        <code>Lattiqa/Config.lean</code>, exécute <code>TfLoader</code> et <code>GhLoader</code>{' '}
        pour produire <code>loadedDeployFlowCurrent</code>, puis génère{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/LoadedSnapshot.lean`}>
          Lattiqa/LoadedSnapshot.lean
        </a>{' '}
        où <code>loadedDeployFlowTarget := applyDeployQuorumPatch prodQuorumPolicy loadedDeployFlowCurrent</code>{' '}
        (vue tableau :{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md`}>LOADED_MODEL_REVIEW.md</a>).{' '}
        <code>turbo-lean build</code> compile le binaire <code>lattiqa-verify</code> (placé dans{' '}
        <code>.lake/build/bin/</code> par compatibilité de layout, <code>turbo-lean</code>{' '}
        n&apos;ayant pas de sous-commande <code>exe</code>) et <code>--check-snapshot</code>{' '}
        vérifie en CI qu&apos;il n&apos;y a aucune dérive.
      </p>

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

      <h2 className="section-heading">3. Hypothèses</h2>
      <p>
        Toutes les hypothèses (7 feuilles, dont <code>pubKeysAuthentic</code> sur le registre{' '}
        <code>quorum-pubkeys.json</code>) sont déclarées dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Assumptions.lean`}>
          InfraSpec/Assumptions.lean
        </a>{' '}
        (arbre instancié dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/AssumptionsTree.lean`}>
          Lattiqa/AssumptionsTree.lean
        </a>
        ) et utilisées par le théorème final <code>loaded_deployFlow_target_realWorld_safe</code>.{' '}
        <code>noAwsOutOfBandBypass</code> est temporaire en attendant l&apos;import des policies
        Cedar depuis Terraform.
      </p>

      <ZoomableMermaid
        caption="Arbre des hypothèses (compilé depuis Assumptions.lean)"
        chart={ASSUMPTIONS_TREE_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">4. Méta-gouvernance : protéger les hypothèses (Inv2)</h2>
      <p>
        Une preuve statique suppose les hypothèses figées. Si un utilisateur seul (ex. admin repo
        GitHub) peut modifier <code>config/quorum-pubkeys.json</code>,{' '}
        <code>infra-apply-run.yml</code> ou le ruleset de <code>main</code>, la barrière 2/3 est
        contournée.{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Governance.lean`}>
          InfraSpec/Governance.lean
        </a>{' '}
        formalise ce niveau de gouvernance en Lean 4 (modèle de conception déclaratif dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Governance.lean`}>Lattiqa/Governance.lean</a>{' '}
        en attendant l&apos;export live des rulesets et admins GitHub dans{' '}
        <code>fixtures/gh-gates-current.json</code>) :
      </p>
      <ul>
        <li>
          <strong>Partition explicite (sans régression infinie) :</strong> chaque feuille est
          rattachée à des <strong>artefacts mutables</strong> (Git/API) et/ou des{' '}
          <strong>racines irréductibles</strong> (crypto Ed25519, garde physique des clés, noyaux
          GitHub/AWS — vérifiés sans arête entrante par <code>rootsIrreducible</code>).
        </li>
        <li>
          <strong>Invariant <code>Inv2</code> et robustesse (<code>inv1A_robust</code>) :</strong>{' '}
          aucun acteur seul ne peut modifier un artefact TCB, donc ne peut pas contourner{' '}
          <code>Inv1A</code> par ce biais selon <code>Evolves</code> (les mutations approuvées à
          2/3 sont hors périmètre de cette preuve). Des <strong>contrôles structurels</strong> (
          <code>ungoverned = []</code>, <code>unanchored = []</code>,{' '}
          <code>rootsIrreducible = true</code>) vérifient que chaque artefact mutable a une règle
          entrante et un impact déclaré, et que les 7 feuilles sont référencées ;{' '}
          <code>govTarget_quorum_can_rotate_keys</code> fournit un témoin d&apos;autorisation 2/3
          pour modifier l&apos;artefact de clés.
        </li>
        <li>
          <strong>Code couleur calculé par Lean :</strong>{' '}
          <strong style={{ color: '#dc2626' }}>Rouge</strong> = maillon faible direct (à corriger
          ici) · <strong style={{ color: '#d97706' }}>Ambre pointillé</strong> = compromis par effet
          domino (ou non certifié) · <strong style={{ color: '#16a34a' }}>Vert</strong> = certifié
          protégé par coupe 2/3 (<code>govTarget_all_mutable_protected</code>) ·{' '}
          <strong style={{ color: '#4338ca' }}>Indigo pointillé</strong> = racine irréductible
          (revue humaine).
        </li>
      </ul>

      <LeanCodeBlock
        title="InfraSpec/Governance.lean & Lattiqa/Governance.lean (méta-spec et détection)"
        href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Governance.lean`}
        code={`-- Aucun utilisateur seul ne peut modifier un artefact TCB mutable
def Inv2_NoSingleUserTcbMutation (sys : InfraSystem) (reg : TcbRegistry) : Prop :=
  ∀ a ∈ reg, ∀ u : String, ¬ Reachable sys [u] (.tcb a.id)

-- Si Inv1A et Inv2 tiennent, AUCUNE séquence de mutations par [u] n'atteint la prod
theorem inv1A_robust (sys : InfraSystem) (reg : TcbRegistry)
    (h1A : Inv1A_NoSingleUserProdDeploy sys) (h2 : Inv2_NoSingleUserTcbMutation sys reg) :
    ∀ u s, Evolves reg [u] sys s → ¬ ReachesProdDeploy s [u]

-- Exemple illustratif : un bypass admin 1/1 sur main-ruleset passe Inv1A mais échoue Inv2
theorem govBypass_base_satisfies_1A : Inv1A_NoSingleUserProdDeploy lattiqaGovWithAdminBypass
theorem govBypass_violates_inv2     : ¬ Inv2_NoSingleUserTcbMutation lattiqaGovWithAdminBypass lattiqaTcbRegistry

-- Cible durcie (main-ruleset sous Terraform 2/3) : robuste + rotation légitime 2/3 possible
theorem govTarget_robust :
    ∀ u s, Evolves lattiqaTcbRegistry [u] lattiqaGovTarget s → ¬ ReachesProdDeploy s [u]
theorem govTarget_quorum_can_rotate_keys :
    Reachable lattiqaGovTarget ["alice", "bob"] (.tcb "quorum-pubkeys.json")`}
      />

      <ZoomableMermaid
        caption="Modèle déclaratif — détection d'un bypass admin 1/1 (rouge = cause racine, ambre = cascade)"
        chart={GOVERNANCE_BYPASS_MERMAID}
      />

      <ZoomableMermaid
        caption="Modèle déclaratif — cible durcie : ruleset main sous Terraform 2/3 (vert = certifié protégé, indigo = axiomes)"
        legend="tous les artefacts TCB certifiés"
        chart={GOVERNANCE_TARGET_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">5. La preuve en Lean 4 (justification de l&apos;agent)</h2>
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
    </article>
  )
}
