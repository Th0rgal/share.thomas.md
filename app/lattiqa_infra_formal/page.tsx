import type { Metadata } from 'next'
import LeanCodeBlock from './LeanCodeBlock'
import ZoomableMermaid from './ZoomableMermaid'
import {
  ASSUMPTIONS_TREE_MERMAID,
  COMMIT,
  DEPLOY_FLOW_MERMAID,
  REPO_URL,
  TITLE,
} from './content'

export const metadata: Metadata = {
  title: TITLE,
  description:
    "Vérification en Lean 4 du déploiement Terraform Lattiqa : import Terraform, snapshot, règles 2/3 dans GitHub Actions, hypothèses et preuves.",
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
        {' · '}42 preuves vérifiées · 0 sorry ·{' '}
        <a href="/lattiqa_infra_formal.md">.md</a>
      </div>

      <p>
        Dans <code>Lattiqa/lattiqa-infra</code>, deux flows sont séparés : le{' '}
        <strong>déploiement Terraform</strong> (infra AWS et composants permanents EKS via{' '}
        <code>infra-plan.yml</code> puis <code>infra-apply-run.yml</code> sur GitHub Actions, sans
        ArgoCD) et le <strong>déploiement client</strong> (namespaces clients gérés séparément par{' '}
        <code>lattiqa-delivery</code> avec Kargo et ArgoCD).
      </p>
      <p>
        On se concentre ici sur le <strong>déploiement Terraform</strong> pour les 3 clusters de
        prod (<code>lattiqa-tools</code>, <code>lattiqa-prod-eu</code>,{' '}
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
        Comme il n&apos;y a pas d&apos;ArgoCD dans ce flow, la vérification des 2/3 signatures sur
        le SHA-256 du <code>tfplan</code> se fait dans la GitHub Action{' '}
        <code>infra-apply-run.yml</code> (potentiellement avec le même script Lean 4{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/QuorumVerifier/SignatureQuorum.lean`}>
          SignatureQuorum.lean
        </a>
        ). Le modèle (
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Model.lean`}>Model.lean</a> +{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}>Invariants.lean</a>,
        150 lignes) est un graphe de nœuds (utilisateurs, workflows, rôles IAM, groupes K8s,
        clusters) reliés par des transitions protégées par une condition (policy IAM ou signatures
        2/3).
      </p>

      <hr className="qr-divider" />

      <h2 className="section-heading">1. Modèle et import Terraform</h2>
      <p>
        <strong>Import automatique :</strong>{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/TfLoader.lean`}>TfLoader.lean</a> lit la
        sortie JSON de <code>terraform show -json</code>. Il bloque sur <code>NotResource</code>,{' '}
        <code>NotPrincipal</code>, toute condition IAM inconnue ou JSON invalide, et filtre les
        règles <code>AWS</code> / <code>Federated</code> par principal exact (sans interpréter les
        principaux <code>Service</code> ni les policies managées AWS inconnues). Les gates GitHub
        sont lus par{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/GhLoader.lean`}>GhLoader.lean</a> et
        rafraîchis via{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/scripts/pull-sources.sh`}>scripts/pull-sources.sh</a>.
      </p>

      <LeanCodeBlock
        title="LattiqaFormal/TfLoader.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/TfLoader.lean`}
        code={`def parseTfShowJson (raw : String) : Except String (List TfResource) := ...
def parseIamStatementsStrict (j : Json) : Except String (List ParsedIamStatement) := ...

-- Garde uniquement les règles IAM qui s'appliquent à ce Principal exact
def scopePolicyByPrincipal (pstmts : List ParsedIamStatement)
    (pred : ParsedIamStatement → Bool) : IamPolicy :=
  { statements := (pstmts.filter fun ps => pred ps || ps.awsPrincipals.contains "*").map (·.stmt) }

def lowerTfResources (resources : List TfResource) (prodClusters : List String)
    (workflows : List OidcWorkflowSpec) (irsaSAs : List ...) : Except String InfraSystem := ...`}
      />

      <p>
        <strong>Partie écrite à la main :</strong>{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LattiqaInfra.lean`}>LattiqaInfra.lean</a>{' '}
        définit les 3 opérateurs, les claims OIDC de test, et la fonction{' '}
        <code>applyDeployQuorumPatch</code> qui retire l&apos;accès direct de <code>b0l0k</code>{' '}
        pour passer par <code>gh-tfplan-quorum-verifier</code> (2/3 signatures dans{' '}
        <code>infra-apply-run.yml</code>).
      </p>

      <LeanCodeBlock
        title="LattiqaFormal/LattiqaInfra.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LattiqaInfra.lean#L120-L130`}
        code={`def applyDeployQuorumPatch (policy : QuorumPolicy) (base : InfraSystem) : InfraSystem :=
  let cleanedRules := base.rules.filter fun r =>
    !(r.src == .ghUser "b0l0k" && r.dst == infraApplyWf)
  let quorumRules :=
    policy.authorizedKeys.map (fun u =>
      unconditionalEdge .gh "submit signed tfplan SHA-256" (.ghUser u) ghQuorumVerifier) ++
    [ sigQuorumEdge s!"verify {policy.threshold}/{policy.authorizedKeys.length} tfplan sigs (GH Action / Lean4)"
        ghQuorumVerifier infraApplyWf policy tfPlanDigest ]
  { prodClusters := base.prodClusters, rules := cleanedRules ++ quorumRules }`}
      />

      <p>
        <strong>Génération du snapshot :</strong> Lean ne peut pas exécuter{' '}
        <code>Json.parse</code> directement dans une preuve. À la place,{' '}
        <code>lake exe lattiqa-verify --emit-snapshot</code> lit les JSON et génère un seul fichier
        Lean contenant toutes les transitions chargées et le SHA-256 des sources :{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LoadedSnapshot.lean`}>
          LoadedSnapshot.lean
        </a>{' '}
        (plus la liste complète en tableau dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md`}>LOADED_MODEL_REVIEW.md</a>).
        En CI, <code>--check-snapshot</code> vérifie que ce fichier correspond exactement aux JSON.
      </p>

      <hr className="qr-divider" />

      <h2 className="section-heading">2. Diagramme du modèle (Déploiement Terraform)</h2>
      <p>
        Cliquer sur le diagramme pour l&apos;ouvrir en plein écran et zoomer. Les flèches vertes
        montrent un exemple de déploiement Terraform autorisé à 2 sur 3.
      </p>

      <ZoomableMermaid
        caption="Déploiement Terraform (lattiqa-infra, cible 2/3 dans GitHub Actions)"
        chart={DEPLOY_FLOW_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">3. Spécification cible</h2>
      <p>
        Les deux règles dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}>Invariants.lean</a> :
      </p>

      <LeanCodeBlock
        title="LattiqaFormal/Invariants.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}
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

      <h2 className="section-heading">4. Hypothèses et arbre</h2>
      <p>
        Les preuves reposent sur 5 hypothèses explicites dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Assumptions.lean`}>Assumptions.lean</a>{' '}
        (toutes utilisées par le théorème final <code>realWorld_deployment_safe</code>) :
      </p>
      <ol>
        <li>
          <strong>Cryptographie</strong> (<code>sigUnforgeable</code>) : personne ne peut forger la
          signature d&apos;un autre opérateur.
        </li>
        <li>
          <strong>GitHub Actions</strong> (<code>ghActionsRunsSigVerifier</code>) : le workflow{' '}
          <code>infra-apply-run.yml</code> exécute bien la vérification des 2/3 signatures (script
          Lean 4) sur le <code>tfplan</code> avant <code>terraform apply</code>, et les jetons OIDC
          GitHub sont intègres.
        </li>
        <li>
          <strong>AWS &amp; EKS</strong> : AWS applique bien les policies IAM/OIDC et EKS les
          droits RBAC (<code>awsEnforcesIamAndRbac</code>). <em>Hypothèse temporaire :</em> aucun
          déploiement direct via la Console ou l&apos;API AWS (<code>noAwsOutOfBandBypass</code>),
          en attendant d&apos;ajouter et d&apos;importer les policies Cedar depuis Terraform.
        </li>
        <li>
          <strong>Isolation des déploiements clients</strong> (<code>appCannotSubstituteInfra</code>
          ) : les installations clients gérées séparément par <code>lattiqa-delivery</code> /
          ArgoCD restent confinées à leurs namespaces et ne peuvent pas modifier l&apos;infra
          AWS/EKS.
        </li>
        <li>
          <strong>Import Terraform</strong> (<code>tfAndLoaderSound</code>) :{' '}
          <code>terraform show -json</code> et <code>TfLoader.lean</code> contiennent bien tous les
          accès prod existants.
        </li>
      </ol>
      <p>
        L&apos;arbre ci-dessous est généré directement depuis <code>lattiqaAssumptionTree</code>{' '}
        dans <code>Assumptions.lean</code> (qui copie 1-pour-1 ces 5 blocs) :
      </p>

      <ZoomableMermaid
        caption="Arbre des hypothèses (généré depuis Assumptions.lean)"
        chart={ASSUMPTIONS_TREE_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">5. La preuve en Lean 4</h2>
      <p>
        Dans <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Proofs.lean`}>Proofs.lean</a> :
      </p>
      <ul>
        <li>
          <strong>Avant patch :</strong> on prouve que <code>b0l0k</code> seul atteint{' '}
          <code>lattiqa-prod-eu</code> (la règle 1A est bien cassée sur l&apos;infra actuelle).
        </li>
        <li>
          <strong>Après patch (1A) :</strong> on marque toute la zone avant la vérification 2/3
          dans <code>preQuorumZone</code>. Comme chaque flèche qui sort de cette zone exige au
          moins 2 signatures, un utilisateur seul reste bloqué.
        </li>
        <li>
          <strong>Après patch (1B) :</strong> avec 2 opérateurs distincts, la vérification 2/3
          passe et Lean vérifie automatiquement par <code>decide</code> qu&apos;un chemin IAM + EKS
          valide mène à chacun des 3 clusters.
        </li>
      </ul>

      <LeanCodeBlock
        title="LattiqaFormal/Proofs.lean & Assumptions.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Proofs.lean#L188-L246`}
        code={`-- 1. Infra actuelle : b0l0k seul peut déployer en prod (1A cassée)
theorem loaded_deployFlow_current_violates_1A :
    ¬ Inv1A_NoSingleUserProdDeploy loadedDeployFlowCurrent := by
  intro h1A
  have hreach : Reachable loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") :=
    canReachWithActors_sound loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") 5 (.ghUser "b0l0k")
      (Reachable.actor (by simp)) (by decide)
  exact h1A "b0l0k" ⟨"lattiqa-prod-eu", by decide, hreach⟩

-- 2. Infra patchée : aucun utilisateur seul ne passe la vérif 2/3 (1A prouvée)
theorem loaded_deployFlow_target_satisfies_1A :
    Inv1A_NoSingleUserProdDeploy loadedDeployFlowTarget :=
  inv1A_of_cutSet preQuorumZone loadedDeployFlowTarget
    (fun _ => rfl) (fun _ _ => rfl) (by decide)

-- 3. Infra patchée : 2/3 opérateurs atteignent les 3 clusters (1B prouvée)
theorem loaded_deployFlow_target_satisfies_1B :
    Inv1B_QuorumCanProdDeploy loadedDeployFlowTarget selectedOperators 2 := by
  ...
  rcases hc' with rfl | rfl | rfl
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-tools") 4 infraApplyWf hwf (by decide)
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-prod-eu") 4 infraApplyWf hwf (by decide)
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-prod-us") 4 infraApplyWf hwf (by decide)

-- 4. Lien avec le monde réel : utilise les 5 hypothèses de DeploymentFlowTrust
theorem realWorld_deployment_safe
    (hTrust : DeploymentFlowTrust sys verifySig producedBy keyOf policy tfPlanDigest
                ghActionGatedApply pipelineDeploy awsModelDeploy awsConsoleOrApiBypass appInfraSubstitution)
    (hThresh : policy.threshold ≥ 2) (hInv1A : Inv1A_NoSingleUserProdDeploy sys) :
    ∀ u : String,
      ¬ (ghActionGatedApply [u] ∨ pipelineDeploy [u] ∨ awsConsoleOrApiBypass [u] ∨ appInfraSubstitution [u]) := by
  intro u hreal
  rcases hreal with hgh | hpipe | hcedar | happ
  · exact realWorld_ghAction_safe hTrust hThresh u hgh
  · exact hInv1A u (hTrust.awsControl.awsEnforcesIamAndRbac [u] (hTrust.extractor.tfAndLoaderSound [u] hpipe))
  · exact hTrust.awsControl.noAwsOutOfBandBypass u hcedar
  · exact hTrust.appIsolation.appCannotSubstituteInfra u happ`}
      />
    </article>
  )
}
