import type { Metadata } from 'next'
import Mermaid from '../components/Mermaid'
import {
  APP_FLOW_MERMAID,
  ASSUMPTIONS_TREE_MERMAID,
  COMMIT,
  DEPLOY_FLOW_MERMAID,
  REPO_URL,
  TITLE,
} from './content'

export const metadata: Metadata = {
  title: TITLE,
  description:
    'Rapport minimal de revue de la verification formelle en Lean 4 de l infrastructure Lattiqa : import Terraform, snapshot canonique, specification 1A/1B, arbre d hypotheses et preuves.',
  alternates: {
    canonical: 'https://share.thomas.md/lattiqa_infra_formal',
  },
  robots: { index: false },
}

export default function LattiqaInfraFormalPage() {
  return (
    <article className="prose">
      <h1>{TITLE}</h1>
      <p>
        Rapport de revue de la production finale sur{' '}
        <a href={`${REPO_URL}/tree/${COMMIT}`}>
          <code>Th0rgal/lattiqa-infra-formal@{COMMIT}</code>
        </a>{' '}
        (<code>ci_verified</code>, 41 theorem shards, <code>zero_sorry</code>,{' '}
        <code>zero_native_decide</code>, check anti-drift <code>--check-snapshot</code> OK).{' '}
        <a href="/lattiqa_infra_formal.md">Version Markdown brute (.md)</a>.
      </p>

      <h2>1. Demarche de zero</h2>
      <p>
        L&apos;objectif est de verifier formellement en Lean 4 deux proprietes sur les clusters
        EKS de production (<code>lattiqa-tools</code>, <code>lattiqa-prod-eu</code>,{' '}
        <code>lattiqa-prod-us</code>) :
      </p>
      <ul>
        <li>
          <strong>Surete (Invariant 1A)</strong> : aucun utilisateur GitHub seul ne peut deployer
          sur un cluster de production.
        </li>
        <li>
          <strong>Vivacite (Invariant 1B)</strong> : tout quorum de 2 operateurs distincts parmi 3
          (<code>alice</code>, <code>bob</code>, <code>carol</code>) peut deployer sur chacun des
          3 clusters de production.
        </li>
      </ul>
      <p>
        Le coeur auditable (
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Model.lean`}>
          <code>Model.lean</code>
        </a>{' '}
        +{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}>
          <code>Invariants.lean</code>
        </a>
        ) fait 150 lignes de Lean 4 standard. L&apos;infrastructure est representee comme un graphe
        oriente de <code>Principal</code> (utilisateurs GitHub, workflows, roles AWS IAM, groupes
        et service accounts Kubernetes, clusters EKS) relies par des <code>Rule</code> protegees
        par des <code>Guard</code> (<code>iamAllow</code>, <code>sigQuorum</code>,{' '}
        <code>quorum</code>).
      </p>

      <h2>2. Definition du modele : import Terraform, partie declaree et snapshot</h2>

      <h3>Ce qui est charge depuis Terraform et les JSON sources</h3>
      <p>
        Plutot que de parser du HCL brut, on importe la sortie evaluee{' '}
        <code>terraform show -json</code> (apres resolution des <code>for_each</code>,{' '}
        <code>count</code> et <code>jsonencode</code>). Le loader{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/TfLoader.lean`}>
          <code>TfLoader.lean</code>
        </a>{' '}
        est <strong>fail-closed</strong> : il rejette <code>NotResource</code>,{' '}
        <code>NotPrincipal</code>, tout operateur <code>Condition</code> inconnu, les entiers
        malformes et les ressources incompletes. Chaque statement IAM est filtre par son{' '}
        <code>Principal</code> exact (<code>scopePolicyByPrincipal</code>) afin qu&apos;un{' '}
        <code>Allow</code> ou <code>Deny</code> destine a un autre principal ne contamine jamais
        une arete.
      </p>
      <pre>
        <code>{`-- Extrait de LattiqaFormal/TfLoader.lean (fail-closed + principal-scoped)
def parseTfShowJson (raw : String) : Except String (List TfResource) := ...
def parseIamStatementsStrict (j : Json) : Except String (List ParsedIamStatement) := ...
def scopePolicyByPrincipal (pstmts : List ParsedIamStatement)
    (pred : ParsedIamStatement → Bool) : IamPolicy :=
  { statements := (pstmts.filter fun ps => pred ps || ps.awsPrincipals.contains "*").map (·.stmt) }
def lowerTfResources (resources : List TfResource) (prodClusters : List String)
    (workflows : List OidcWorkflowSpec) (irsaSAs : List ...) : Except String InfraSystem := ...`}</code>
      </pre>
      <p>
        Deux loaders complementaires importent les gates GitHub (
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/GhLoader.lean`}>
          <code>GhLoader.lean</code>
        </a>
        ) et le manifeste applicatif plat de <code>lattiqa-delivery</code> (
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/DeliveryLoader.lean`}>
          <code>DeliveryLoader.lean</code>
        </a>
        ). Le script{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/scripts/pull-sources.sh`}>
          <code>scripts/pull-sources.sh</code>
        </a>{' '}
        permet de rafraichir ces 3 JSON sources, re-emettre le snapshot et relancer la verification.
      </p>

      <h3>Ce qui est declare / patche en Lean</h3>
      <p>
        La partie ecrite a la main dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LattiqaInfra.lean`}>
          <code>LattiqaInfra.lean</code>
        </a>{' '}
        se limite aux parametres cibles (<code>prodQuorumPolicy</code> 2-sur-3,{' '}
        <code>selectedOperators</code>, claims OIDC de test) et au patch explicite{' '}
        <code>applyDeployQuorumPatch</code> qui retire le dispatch 1/1 <code>b0l0k</code> et insere
        le hook cryptographique <code>argocd-infra-quorum-hook</code> dans{' '}
        <code>lattiqa-tools</code> :
      </p>
      <pre>
        <code>{`def applyDeployQuorumPatch (policy : QuorumPolicy) (base : InfraSystem) : InfraSystem :=
  let cleanedRules := base.rules.filter fun r =>
    !(r.src == .ghUser "b0l0k" && r.dst == infraApplyWf)
  let quorumRules :=
    policy.authorizedKeys.map (fun u =>
      unconditionalEdge .gh "submit signed tfplan (untrusted GH)" (.ghUser u) infraQuorumHook) ++
    [ sigQuorumEdge s!"verify {policy.threshold}/{policy.authorizedKeys.length} tfplan sigs (Argo/cluster hook)"
        infraQuorumHook infraApplyWf policy tfPlanDigest ]
  { prodClusters := base.prodClusters, rules := cleanedRules ++ quorumRules }`}</code>
      </pre>

      <h3>Compilation en un snapshot canonique unique (zero duplication)</h3>
      <p>
        Comme <code>Lean.Json.parse</code> utilise des fonctions <code>partial</code>, le noyau
        Lean ne peut pas reduire le parsing JSON directement dans <code>by decide</code>. Pour
        eviter toute duplication manuelle, la commande{' '}
        <code>lake exe lattiqa-verify --emit-snapshot</code> execute les loaders JSON et genere de
        maniere deterministe un fichier Lean purement declaratif contenant les empreintes SHA-256
        des sources et 100 % des regles chargees, ainsi qu&apos;un rapport tabulaire :
      </p>
      <ul>
        <li>
          Snapshot Lean 4 canonique :{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LoadedSnapshot.lean`}>
            <code>LattiqaFormal/LoadedSnapshot.lean</code>
          </a>
        </li>
        <li>
          Revue tabulaire et diagrammes complets :{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md`}>
            <code>LOADED_MODEL_REVIEW.md</code>
          </a>
        </li>
      </ul>
      <p>
        Les preuves de <code>Proofs.lean</code> portent directement sur{' '}
        <code>loadedDeployFlowCurrent</code>, <code>loadedDeployFlowTarget</code> et{' '}
        <code>loadedAppFlowTarget</code>. En CI,{' '}
        <code>lake exe lattiqa-verify --check-snapshot</code> re-execute l&apos;import JSON et
        echoue si <code>LoadedSnapshot.lean</code> diverge ne serait-ce que d&apos;un octet.
      </p>

      <h2>3. Visualisation Mermaid du modele</h2>

      <h3>Flow de Deploiement (Infra, cible 2/3, focus de la preuve)</h3>
      <p>
        Les noeuds encadres en vert et les fleches doubles <code>==&gt;</code> mettent en evidence
        un chemin temoin valide d&apos;un deploiement autorise en quorum 2/3 (vivacite 1B). Les
        fleches fines montrent les autres chemins du graphe (autres operateurs et clusters{' '}
        <code>lattiqa-tools</code> / <code>lattiqa-prod-us</code>).
      </p>
      <Mermaid chart={DEPLOY_FLOW_MERMAID} />

      <h3>Flow Applicatif (<code>lattiqa-delivery</code>, graphe separe)</h3>
      <p>
        Importe separement via <code>DeliveryLoader.lean</code> et les aretes IRSA ArgoCD issues de
        Terraform. La chaine GitHub/CI/Kargo est volontairement non fiable (1/1) ; la coupe de
        surete se fait au niveau de <code>argocd-quorum-hook</code> dans <code>lattiqa-tools</code>.
      </p>
      <Mermaid chart={APP_FLOW_MERMAID} />

      <h2>4. Specification cible</h2>
      <p>
        Dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}>
          <code>LattiqaFormal/Invariants.lean</code>
        </a>{' '}
        (21 lignes) :
      </p>
      <pre>
        <code>{`def ReachesProdDeploy (sys : InfraSystem) (actors : List String) : Prop :=
  ∃ c ∈ sys.prodClusters, Reachable sys actors (.prodCluster c)

/-- Invariant 1A (Safety): aucun utilisateur GitHub seul ne peut deployer en prod. -/
def Inv1A_NoSingleUserProdDeploy (sys : InfraSystem) : Prop :=
  ∀ u : String, ¬ ReachesProdDeploy sys [u]

/-- Invariant 1B (Fleet-wide Liveness): tout quorum de k operateurs distincts de ops
    peut deployer sur CHAQUE cluster de production. -/
def Inv1B_QuorumCanProdDeploy (sys : InfraSystem) (ops : List String) (k : Nat) : Prop :=
  sys.prodClusters ≠ [] ∧ ops.Nodup ∧ ops.length ≥ k ∧
  ∀ c ∈ sys.prodClusters, ∀ actors : List String,
    (∀ u ∈ actors, u ∈ ops) → actors.Nodup → actors.length ≥ k →
    Reachable sys actors (.prodCluster c)`}</code>
      </pre>
      <p>
        Le verificateur cryptographique de quorum est isole dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/QuorumVerifier/SignatureQuorum.lean`}>
          <code>LattiqaFormal/QuorumVerifier/SignatureQuorum.lean</code>
        </a>
        , avec deux lemmes prouves de maniere autonome :{' '}
        <code>verifySignatureQuorum_no_single_signer</code> (un signataire unique echoue toujours
        des que <code>threshold &ge; 2</code>) et{' '}
        <code>verifySignatureQuorum_quorum_succeeds</code> (tout ensemble de <code>k</code>{' '}
        signataires distincts autorises passe).
      </p>

      <h2>5. Liste des hypotheses et arbre compile</h2>
      <p>
        Toutes les hypotheses reliant le modele formel a l&apos;infrastructure reelle sont
        formalisees dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Assumptions.lean`}>
          <code>LattiqaFormal/Assumptions.lean</code>
        </a>{' '}
        sous forme de 5 couches imbriquees dans <code>DeploymentFlowTrust</code>. Chaque feuille
        est un champ <code>Prop</code> effectivement consomme par le theoreme{' '}
        <code>realWorld_deployment_safe</code> :
      </p>
      <ol>
        <li>
          <strong>Cryptographie (<code>CryptoTrust.sigUnforgeable</code>)</strong> : un operateur
          seul ne peut pas forger la signature cryptographique d&apos;un autre (cles privees
          isolees ; satisfiabilite non-contradictoire prouvee par{' '}
          <code>cryptoTrust_satisfiable</code>).
        </li>
        <li>
          <strong>Hook Argo / Cluster (<code>VerifierHookTrust.hookEnforcesSigQuorum</code>)</strong>{' '}
          : la verification des signatures 2/3 s&apos;execute dans le hook ArgoCD/cluster (et non
          dans GitHub Actions). GitHub Actions n&apos;est pas dans la TCB du quorum.
        </li>
        <li>
          <strong>Plan de controle AWS et EKS (<code>AwsControlPlaneTrust</code>)</strong> :
          <ul>
            <li>
              <code>awsEnforcesIamAndRbac</code> : AWS STS valide reellement les jetons OIDC, IAM
              applique les policies modelisees et EKS applique les Access Entries / RBAC Kubernetes
              (tout deploiement via le pipeline simule un chemin du graphe Lean 4).
            </li>
            <li>
              <code>noAwsOutOfBandBypass</code> (temporaire, en attente des policies Cedar) : aucun
              operateur ne contourne le pipeline via la Console AWS, la CLI/API AWS ou un role
              admin/break-glass. Cette hypothese sera remplacee par l&apos;import formel des
              policies Cedar/SCP depuis Terraform avec la semantique AWS.
            </li>
          </ul>
        </li>
        <li>
          <strong>Isolation applicative (<code>AppIsolationTrust.appCannotSubstituteInfra</code>)</strong>{' '}
          : l&apos;application deployee (issue de <code>lattiqa-delivery</code>) reste confinee a
          ses namespaces Kubernetes et ne peut pas modifier ni substituer l&apos;infrastructure
          AWS/EKS.
        </li>
        <li>
          <strong>Import Terraform (<code>ExtractorTrust.tfAndLoaderSound</code>)</strong> :{' '}
          <code>terraform show -json</code> et <code>TfLoader.lean</code> capturent fidelement tous
          les roles IAM, trusts OIDC et acces EKS de production.
        </li>
      </ol>

      <h3>Comment l&apos;arbre est produit</h3>
      <p>
        Dans <code>Assumptions.lean</code>, la valeur <code>lattiqaAssumptionTree : AssumptionNode</code>{' '}
        est un miroir 1-pour-1 des 5 structures Lean de <code>DeploymentFlowTrust</code>. Les
        fonctions <code>AssumptionNode.toMermaid</code> et <code>AssumptionNode.toD2</code>{' '}
        compilent directement cette valeur en diagramme lors de <code>lake exe lattiqa-verify</code>{' '}
        :
      </p>
      <Mermaid chart={ASSUMPTIONS_TREE_MERMAID} />

      <h2>6. La preuve en Lean 4</h2>
      <p>
        Les preuves dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Proofs.lean`}>
          <code>LattiqaFormal/Proofs.lean</code>
        </a>{' '}
        s&apos;appuient sur trois mecanismes simples :
      </p>
      <ul>
        <li>
          <strong>Surete 1A par coupe de graphe (<code>inv1A_of_cutSet</code>)</strong> : on
          partitionne les noeuds via <code>preQuorumZone</code> (tout ce qui est avant les hooks
          cryptographiques, y compris les utilisateurs, branches Git et workflows de build). Le
          theoreme prouve par induction sur <code>Reachable</code> que si toute arete franchissant
          la frontiere porte un garde <code>sigQuorum</code> de seuil &ge; 2, aucun acteur unique{' '}
          <code>[u]</code> ne peut quitter <code>preQuorumZone</code> ni atteindre un cluster de
          prod.
        </li>
        <li>
          <strong>Vivacite 1B sans litteraux IAM codes en dur</strong> : pour tout duo distinct{' '}
          <code>u :: rest</code> dans <code>selectedOperators</code>,{' '}
          <code>sigQuorum_passes_of_subset_nodup</code> prouve le franchissement du hook, puis{' '}
          <code>canReachActorFree_sound</code> verifie par <code>decide</code> que chacun des 3
          clusters (<code>lattiqa-tools</code>, <code>lattiqa-prod-eu</code>,{' '}
          <code>lattiqa-prod-us</code>) est atteignable a travers les policies IAM et RBAC issues
          du JSON Terraform.
        </li>
        <li>
          <strong>Non-vacuite</strong> : <code>loaded_deployFlow_current_violates_1A</code> prouve
          l&apos;exploitabilite 1/1 de <code>b0l0k</code> sur la baseline actuelle, et{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Mutants.lean`}>
            <code>Mutants.lean</code>
          </a>{' '}
          verifie 5 mutants violant 1A et 1 mutant (seuil 3/3) violant 1B.
        </li>
      </ul>

      <pre>
        <code>{`-- 1. Baseline actuelle (chargee du JSON) : viole 1A via b0l0k
theorem loaded_deployFlow_current_violates_1A :
    ¬ Inv1A_NoSingleUserProdDeploy loadedDeployFlowCurrent := by
  intro h1A
  have hreach : Reachable loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") :=
    canReachWithActors_sound loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") 5 (.ghUser "b0l0k")
      (Reachable.actor (by simp)) (by decide)
  exact h1A "b0l0k" ⟨"lattiqa-prod-eu", by decide, hreach⟩

-- 2. Cible patchee (chargee du JSON) : satisfait 1A (coupe au hook cluster)
theorem loaded_deployFlow_target_satisfies_1A :
    Inv1A_NoSingleUserProdDeploy loadedDeployFlowTarget :=
  inv1A_of_cutSet preQuorumZone loadedDeployFlowTarget
    (fun _ => rfl) (fun _ _ => rfl) (by decide)

-- 3. Cible patchee : satisfait 1B sur les 3 clusters de production
theorem loaded_deployFlow_target_satisfies_1B :
    Inv1B_QuorumCanProdDeploy loadedDeployFlowTarget selectedOperators 2 := by
  refine ⟨by decide, by decide, by decide, ?_⟩
  intro c hc actors hsub hnodup hlen
  cases actors with
  | nil => simp at hlen
  | cons u rest =>
      have huMem : u ∈ selectedOperators := hsub u (by simp)
      have hsigOk := sigQuorum_passes_of_subset_nodup (u :: rest) tfPlanDigest hsub hnodup hlen
      ...
      rcases hc' with rfl | rfl | rfl
      · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-tools") 4 infraApplyWf hwf (by decide)
      · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-prod-eu") 4 infraApplyWf hwf (by decide)
      · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-prod-us") 4 infraApplyWf hwf (by decide)

-- 4. Pont vers le monde reel (consomme les 5 couches de DeploymentFlowTrust)
theorem realWorld_deployment_safe
    (hTrust : DeploymentFlowTrust sys verifySig producedBy keyOf policy releaseDigest
                hookGatedDeploy pipelineDeploy awsModelDeploy awsConsoleOrApiBypass appInfraSubstitution)
    (hThresh : policy.threshold ≥ 2)
    (hInv1A : Inv1A_NoSingleUserProdDeploy sys) :
    ∀ u : String,
      ¬ (hookGatedDeploy [u] ∨ pipelineDeploy [u] ∨ awsConsoleOrApiBypass [u] ∨ appInfraSubstitution [u]) := by
  intro u hreal
  rcases hreal with hhook | hpipe | hcedar | happ
  · exact realWorld_hook_safe hTrust hThresh u hhook
  · exact hInv1A u (hTrust.awsControl.awsEnforcesIamAndRbac [u] (hTrust.extractor.tfAndLoaderSound [u] hpipe))
  · exact hTrust.awsControl.noAwsOutOfBandBypass u hcedar
  · exact hTrust.appIsolation.appCannotSubstituteInfra u happ`}</code>
      </pre>
    </article>
  )
}
