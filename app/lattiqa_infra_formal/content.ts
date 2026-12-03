export const TITLE = 'Lattiqa Infra: Verification Formelle en Lean 4'

export const DEPLOY_FLOW_MERMAID = `flowchart LR
  subgraph gh_users["GitHub Operators"]
    gh_user_alice["GitHub User: alice"]
    gh_user_bob["GitHub User: bob"]
    gh_user_carol["GitHub User: carol"]
  end
  subgraph gh_infra["Infra Flow (Lattiqa/lattiqa-infra · Terraform)"]
    gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main["GH Workflow: infra-apply-run.yml @ refs/heads/main"]
  end
  subgraph aws_tools["AWS Tools Account (lattiqa-tools · ArgoCD + Quorum Hook)"]
    aws_role_474398633918_lattiqa_infra_tools_apply["IAM Role: lattiqa-infra-tools-apply (474398633918)"]
    k8s_grp_lattiqa_tools_lattiqa_infra_component_apply["K8s Group: lattiqa-infra-component-apply"]
    prod_lattiqa_tools["PROD EKS: lattiqa-tools"]
    verifier_lattiqa_tools_argocd_infra_quorum_hook["Quorum Verifier: argocd-infra-quorum-hook"]
  end
  subgraph aws_eu["AWS Production EU (lattiqa-prod-eu)"]
    aws_role_eu_acct_lattiqa_infra_eu_apply["IAM Role: lattiqa-infra-eu-apply (eu-acct)"]
    k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply["K8s Group: lattiqa-infra-component-apply"]
    prod_lattiqa_prod_eu["PROD EKS: lattiqa-prod-eu"]
  end
  subgraph aws_us["AWS Production US (lattiqa-prod-us)"]
    aws_role_us_acct_lattiqa_infra_us_apply["IAM Role: lattiqa-infra-us-apply (us-acct)"]
    k8s_grp_lattiqa_prod_us_lattiqa_infra_component_apply["K8s Group: lattiqa-infra-component-apply"]
    prod_lattiqa_prod_us["PROD EKS: lattiqa-prod-us"]
  end
  gh_user_alice ==>|"[GH] submit signed tfplan (untrusted GH)"| verifier_lattiqa_tools_argocd_infra_quorum_hook
  gh_user_bob -->|"[GH] submit signed tfplan (untrusted GH)"| verifier_lattiqa_tools_argocd_infra_quorum_hook
  gh_user_carol -->|"[GH] submit signed tfplan (untrusted GH)"| verifier_lattiqa_tools_argocd_infra_quorum_hook
  verifier_lattiqa_tools_argocd_infra_quorum_hook ==>|"[Crypto 2/3] verify 2/3 tfplan sigs (Argo/cluster hook)"| gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main
  gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main -->|"[TF] OIDC AssumeRole (lattiqa-infra-tools-apply)"| aws_role_474398633918_lattiqa_infra_tools_apply
  gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main ==>|"[TF] OIDC AssumeRole (lattiqa-infra-eu-apply)"| aws_role_eu_acct_lattiqa_infra_eu_apply
  gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main -->|"[TF] OIDC AssumeRole (lattiqa-infra-us-apply)"| aws_role_us_acct_lattiqa_infra_us_apply
  aws_role_474398633918_lattiqa_infra_tools_apply -->|"[TF] eks_access_entry (lattiqa-infra-component-apply)"| k8s_grp_lattiqa_tools_lattiqa_infra_component_apply
  aws_role_eu_acct_lattiqa_infra_eu_apply ==>|"[TF] eks_access_entry (lattiqa-infra-component-apply)"| k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply
  aws_role_us_acct_lattiqa_infra_us_apply -->|"[TF] eks_access_entry (lattiqa-infra-component-apply)"| k8s_grp_lattiqa_prod_us_lattiqa_infra_component_apply
  k8s_grp_lattiqa_tools_lattiqa_infra_component_apply -->|"[K8s] K8s ClusterRoleBinding (lattiqa-infra-component-apply)"| prod_lattiqa_tools
  k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply ==>|"[K8s] K8s ClusterRoleBinding (lattiqa-infra-component-apply)"| prod_lattiqa_prod_eu
  k8s_grp_lattiqa_prod_us_lattiqa_infra_component_apply -->|"[K8s] K8s ClusterRoleBinding (lattiqa-infra-component-apply)"| prod_lattiqa_prod_us
  classDef quorum stroke:#16a34a,stroke-width:3px
  class aws_role_eu_acct_lattiqa_infra_eu_apply,gh_user_alice,gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main,k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply,prod_lattiqa_prod_eu,verifier_lattiqa_tools_argocd_infra_quorum_hook quorum`

export const APP_FLOW_MERMAID = `flowchart LR
  subgraph gh_users["GitHub Operators"]
    gh_user_alice["GitHub User: alice"]
    gh_user_bob["GitHub User: bob"]
    gh_user_carol["GitHub User: carol"]
  end
  subgraph gh_app["App Flow (lattiqa-platform -> GHCR -> lattiqa-delivery)"]
    git_Lattiqa_lattiqa_platform_main["Git: Lattiqa/lattiqa-platform (main)"]
    gh_wf_Lattiqa_lattiqa_platform_build_image_yml_refs_heads_main["GH Workflow: build-image.yml @ refs/heads/main"]
    docker_ghcr_io_lattiqa_platform_sha256_platform_release_v1["Docker Image: ghcr.io/lattiqa/platform (sha256:platform-release-v1)"]
    git_Lattiqa_lattiqa_delivery_deploy_prod["Git: Lattiqa/lattiqa-delivery (deploy/prod)"]
  end
  subgraph aws_tools["AWS Tools Account (lattiqa-tools · ArgoCD + Quorum Hook)"]
    verifier_lattiqa_tools_argocd_quorum_hook["Quorum Verifier: argocd-quorum-hook"]
    k8s_sa_lattiqa_tools_argocd_argocd_application_controller["K8s SA: argocd/argocd-application-controller"]
    k8s_sa_lattiqa_tools_argocd_argocd_server["K8s SA: argocd/argocd-server"]
    aws_role_474398633918_lattiqa_argocd["IAM Role: lattiqa-argocd (474398633918)"]
  end
  subgraph aws_eu["AWS Production EU (lattiqa-prod-eu)"]
    aws_role_eu_acct_lattiqa_argocd_target["IAM Role: lattiqa-argocd-target (eu-acct)"]
    k8s_grp_lattiqa_prod_eu_lattiqa_argocd["K8s Group: lattiqa-argocd"]
    prod_lattiqa_prod_eu["PROD EKS: lattiqa-prod-eu"]
  end
  subgraph aws_us["AWS Production US (lattiqa-prod-us)"]
    aws_role_us_acct_lattiqa_argocd_target["IAM Role: lattiqa-argocd-target (us-acct)"]
    k8s_grp_lattiqa_prod_us_lattiqa_argocd["K8s Group: lattiqa-argocd"]
    prod_lattiqa_prod_us["PROD EKS: lattiqa-prod-us"]
  end
  gh_user_alice ==>|"[GH] push / PR (no GH trust assumed)"| git_Lattiqa_lattiqa_platform_main
  gh_user_bob -->|"[GH] push / PR (no GH trust assumed)"| git_Lattiqa_lattiqa_platform_main
  gh_user_carol -->|"[GH] push / PR (no GH trust assumed)"| git_Lattiqa_lattiqa_platform_main
  git_Lattiqa_lattiqa_platform_main ==>|"[GH] CI build (lattiqa-platform)"| gh_wf_Lattiqa_lattiqa_platform_build_image_yml_refs_heads_main
  gh_wf_Lattiqa_lattiqa_platform_build_image_yml_refs_heads_main ==>|"[GH] publish Docker image@sha256"| docker_ghcr_io_lattiqa_platform_sha256_platform_release_v1
  docker_ghcr_io_lattiqa_platform_sha256_platform_release_v1 ==>|"[GH] update release commit (Kargo/GitOps)"| git_Lattiqa_lattiqa_delivery_deploy_prod
  git_Lattiqa_lattiqa_delivery_deploy_prod ==>|"[Argo] PreSync hook: check release sigs"| verifier_lattiqa_tools_argocd_quorum_hook
  verifier_lattiqa_tools_argocd_quorum_hook ==>|"[Crypto 2/3] verify 2/3 image digest sigs"| k8s_sa_lattiqa_tools_argocd_argocd_application_controller
  k8s_sa_lattiqa_tools_argocd_argocd_application_controller ==>|"[TF] IRSA AssumeRole (lattiqa-argocd)"| aws_role_474398633918_lattiqa_argocd
  k8s_sa_lattiqa_tools_argocd_argocd_server -->|"[TF] IRSA AssumeRole (lattiqa-argocd)"| aws_role_474398633918_lattiqa_argocd
  aws_role_474398633918_lattiqa_argocd ==>|"[TF] sts:AssumeRole (lattiqa-argocd -> lattiqa-argocd-target)"| aws_role_eu_acct_lattiqa_argocd_target
  aws_role_474398633918_lattiqa_argocd -->|"[TF] sts:AssumeRole (lattiqa-argocd -> lattiqa-argocd-target)"| aws_role_us_acct_lattiqa_argocd_target
  aws_role_eu_acct_lattiqa_argocd_target ==>|"[TF] eks_access_entry (lattiqa-argocd)"| k8s_grp_lattiqa_prod_eu_lattiqa_argocd
  aws_role_us_acct_lattiqa_argocd_target -->|"[TF] eks_access_entry (lattiqa-argocd)"| k8s_grp_lattiqa_prod_us_lattiqa_argocd
  k8s_grp_lattiqa_prod_eu_lattiqa_argocd ==>|"[K8s] K8s RoleBinding (lattiqa-argocd)"| prod_lattiqa_prod_eu
  k8s_grp_lattiqa_prod_us_lattiqa_argocd -->|"[K8s] K8s RoleBinding (lattiqa-argocd)"| prod_lattiqa_prod_us
  classDef quorum stroke:#2563eb,stroke-width:3px
  class aws_role_474398633918_lattiqa_argocd,aws_role_eu_acct_lattiqa_argocd_target,docker_ghcr_io_lattiqa_platform_sha256_platform_release_v1,gh_user_alice,gh_wf_Lattiqa_lattiqa_platform_build_image_yml_refs_heads_main,git_Lattiqa_lattiqa_delivery_deploy_prod,git_Lattiqa_lattiqa_platform_main,k8s_grp_lattiqa_prod_eu_lattiqa_argocd,k8s_sa_lattiqa_tools_argocd_argocd_application_controller,prod_lattiqa_prod_eu,verifier_lattiqa_tools_argocd_quorum_hook quorum`

export const ASSUMPTIONS_TREE_MERMAID = `flowchart TD
  root_tcb["DeploymentFlowTrust (Hypotheses de confiance) [Global]\\nChaque feuille est consommee par la preuve Lean4 (zero confiance GitHub)"]
  root_tcb --> crypto_trust
  root_tcb --> hook_trust
  root_tcb --> aws_trust
  root_tcb --> app_isolation
  root_tcb --> extractor_trust

  crypto_trust["1. Cryptographie (CryptoTrust) [Crypto]\\nBase de confiance minimale (satisfiabilite prouvee)"]
  crypto_trust --> sig_unforgeable
  sig_unforgeable["Signatures infalsifiables (sigUnforgeable)\\nUn operateur seul ne peut pas forger la signature d'un autre (cles privees isolees)"]

  hook_trust["2. Hook de verification Argo / Cluster (VerifierHookTrust) [Zero GH]\\nRemplace l'ancien GithubInfraTrust : GitHub Actions n'est PAS dans la TCB"]
  hook_trust --> hook_enforces_quorum
  hook_enforces_quorum["Execution du hook 2/3 (hookEnforcesSigQuorum)\\nLa verification des signatures 2/3 s'execute dans le hook Argo/cluster (jamais dans GitHub)"]

  aws_trust["3. Plan de controle AWS & EKS (AwsControlPlaneTrust) [AWS / EKS]\\nCe qu'AWS et Kubernetes garantissent reellement a l'execution"]
  aws_trust --> aws_iam_rbac
  aws_trust --> cedar_gap
  aws_iam_rbac["Application reelle IAM & RBAC (awsEnforcesIamAndRbac)\\nAWS STS valide les jetons OIDC, IAM applique les policies et EKS applique les Access Entries/RBAC"]
  cedar_gap["Pas de contournement Console/API AWS (noAwsOutOfBandBypass) [A prouver (Cedar)]\\nTEMPORAIRE (en attente des policies Cedar) : aucun acces direct Console/API/admin hors pipeline"]

  app_isolation["4. Isolation applicative (AppIsolationTrust) [App Isolation]\\nSepare la preuve infra du flow applicatif lattiqa-delivery"]
  app_isolation --> app_no_sub
  app_no_sub["L'app ne peut pas substituer l'infra (appCannotSubstituteInfra)\\nL'application deployee reste confinee a ses namespaces et ne peut pas modifier AWS/EKS"]

  extractor_trust["5. Import Terraform (ExtractorTrust) [Import TF]\\nFidelite de l'extraction de l'infra reelle vers Lean4"]
  extractor_trust --> tf_loader_sound
  tf_loader_sound["Completude terraform show -json (tfAndLoaderSound)\\nterraform show -json + TfLoader capturent tous les roles IAM, OIDC et acces EKS de prod"]`

export const REPO_URL = 'https://github.com/Th0rgal/lattiqa-infra-formal'
export const COMMIT = 'c05c7ef'

export const RAW_MARKDOWN = `# ${TITLE}

Commit verifie : [\`${COMMIT}\`](${REPO_URL}/tree/${COMMIT}) (\`ci_verified\`, 41 theorem shards, \`zero_sorry\`, \`zero_native_decide\`, \`--check-snapshot\` OK).

## 1. Objectif et demarche de zero

L'objectif est de prouver formellement en Lean 4 deux proprietes sur l'infrastructure de production Lattiqa (clusters EKS \`lattiqa-tools\`, \`lattiqa-prod-eu\`, \`lattiqa-prod-us\`) :

1. **Surete (Invariant 1A)** : aucun utilisateur GitHub seul ne peut deployer en production.
2. **Vivacite (Invariant 1B)** : tout quorum de 2 operateurs distincts parmi 3 (\`alice\`, \`bob\`, \`carol\`) peut deployer sur l'ensemble des clusters de production.

Le noyau auditable (\`Model.lean\` + \`Invariants.lean\`) fait 150 lignes de Lean 4 standard, sans \`sorry\` ni \`native_decide\`. L'infrastructure est modelisee comme un graphe oriente de \`Principal\` (utilisateurs GitHub, workflows, roles IAM, groupes/SA Kubernetes, clusters EKS) relies par des \`Rule\` protegees par des \`Guard\` (\`iamAllow\`, \`sigQuorum\`, \`quorum\`).

## 2. Definition du modele : import Terraform, partie declaree et snapshot

### Ce qui est charge depuis Terraform (\`TfLoader.lean\`)

On importe la sortie evaluee \`terraform show -json\` (apres resolution des \`for_each\`, \`count\` et \`jsonencode\`), et non du HCL brut. Le parser est fail-closed : il rejette \`NotResource\`, \`NotPrincipal\`, tout operateur \`Condition\` inconnu, les entiers malformes et les ressources incompletes. Chaque statement IAM est filtre par son \`Principal\` exact avant d'etre attache a une arete.

- [TfLoader.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/TfLoader.lean) : \`parseTfShowJson\`, \`parseIamStatementsStrict\`, \`scopePolicyByPrincipal\`, \`lowerTfResources\`.
- [GhLoader.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/GhLoader.lean) : import des gates de workflows GitHub.
- [DeliveryLoader.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/DeliveryLoader.lean) : import deterministe du flow applicatif depuis un manifeste JSON plat (\`delivery-app-flow.json\`).
- [scripts/pull-sources.sh](${REPO_URL}/blob/${COMMIT}/scripts/pull-sources.sh) : script de rafraichissement des JSON sources.

### Ce qui est declare / patche en Lean (\`LattiqaInfra.lean\`)

Le fichier [LattiqaInfra.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LattiqaInfra.lean) declare uniquement :
- les constantes de politique cible (\`prodQuorumPolicy\` 2-sur-3, liste \`selectedOperators\`, claims OIDC de test),
- la fonction explicite de patch \`applyDeployQuorumPatch\` qui retire l'entree 1/1 \`b0l0k\` et insere le hook cryptographique \`argocd-infra-quorum-hook\` dans \`lattiqa-tools\`.

### Compilation en un snapshot canonique unique

Comme \`Lean.Json.parse\` est \`partial\`, le noyau Lean ne peut pas reduire le parsing JSON directement dans \`by decide\`. Pour supprimer toute duplication manuelle, \`lake exe lattiqa-verify --emit-snapshot\` execute les vrais loaders JSON et genere automatiquement deux fichiers :

- **Snapshot Lean 4** : [LattiqaFormal/LoadedSnapshot.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LoadedSnapshot.lean) (hash SHA-256 des JSON sources + 100 % des regles chargees triees de facon deterministe).
- **Document de review** : [LOADED_MODEL_REVIEW.md](${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md) (tableaux plats + diagrammes Mermaid).

La commande \`lake exe lattiqa-verify --check-snapshot\` re-execute l'import JSON et echoue au moindre octet de divergence avec \`LoadedSnapshot.lean\`.

## 3. Visualisation Mermaid du modele

### Flow de Deploiement (Infra, cible 2/3, focus de la preuve)

Les bordures et fleches vertes epaisses montrent un chemin temoin valide d'un deploiement en quorum 2/3 (vivacite 1B).

\`\`\`mermaid
${DEPLOY_FLOW_MERMAID}
\`\`\`

### Flow Applicatif (\`lattiqa-delivery\`, graphe separe)

\`\`\`mermaid
${APP_FLOW_MERMAID}
\`\`\`

## 4. Specification cible

Dans [Invariants.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean) (21 lignes) :

\`\`\`lean
def ReachesProdDeploy (sys : InfraSystem) (actors : List String) : Prop :=
  ∃ c ∈ sys.prodClusters, Reachable sys actors (.prodCluster c)

def Inv1A_NoSingleUserProdDeploy (sys : InfraSystem) : Prop :=
  ∀ u : String, ¬ ReachesProdDeploy sys [u]

def Inv1B_QuorumCanProdDeploy (sys : InfraSystem) (ops : List String) (k : Nat) : Prop :=
  sys.prodClusters ≠ [] ∧ ops.Nodup ∧ ops.length ≥ k ∧
  ∀ c ∈ sys.prodClusters, ∀ actors : List String,
    (∀ u ∈ actors, u ∈ ops) → actors.Nodup → actors.length ≥ k →
    Reachable sys actors (.prodCluster c)
\`\`\`

La verification cryptographique 2-sur-3 est isolee dans [QuorumVerifier/SignatureQuorum.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/QuorumVerifier/SignatureQuorum.lean) avec deux theoremes autonomes (\`verifySignatureQuorum_no_single_signer\` et \`verifySignatureQuorum_quorum_succeeds\`).

## 5. Liste des hypotheses et arbre compile

Toutes les hypotheses sont formalisees dans [Assumptions.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Assumptions.lean) sous forme de 5 couches imbriquees dans \`DeploymentFlowTrust\`. Chaque feuille est un champ \`Prop\` reellement consomme par \`realWorld_deployment_safe\` (supprimer n'importe quelle feuille casse la compilation) :

1. **CryptoTrust (\`sigUnforgeable\`)** : un operateur seul ne peut pas forger la signature d'un autre (satisfiabilite prouvee par \`cryptoTrust_satisfiable\`).
2. **VerifierHookTrust (\`hookEnforcesSigQuorum\`)** : la verification 2/3 s'execute dans le hook Argo/cluster (\`lattiqa-tools\`), jamais dans GitHub Actions (zero confiance GitHub).
3. **AwsControlPlaneTrust** :
   - \`awsEnforcesIamAndRbac\` : AWS STS valide les jetons OIDC, IAM applique les policies et EKS applique les Access Entries / RBAC.
   - \`noAwsOutOfBandBypass\` (temporaire, en attente des policies Cedar) : aucun contournement direct via la Console AWS, l'API/CLI ou un role admin hors pipeline.
4. **AppIsolationTrust (\`appCannotSubstituteInfra\`)** : l'application deployee (\`lattiqa-delivery\`) reste confinee a ses namespaces et ne peut pas modifier ni substituer l'infra AWS/EKS.
5. **ExtractorTrust (\`tfAndLoaderSound\`)** : \`terraform show -json\` et \`TfLoader.lean\` capturent tous les roles IAM, OIDC et acces EKS de production.

L'arbre ci-dessous est compile automatiquement depuis la definition Lean \`lattiqaAssumptionTree\` (miroir 1-pour-1 de \`DeploymentFlowTrust\`) via \`lattiqaAssumptionTree.toMermaid\` :

\`\`\`mermaid
${ASSUMPTIONS_TREE_MERMAID}
\`\`\`

## 6. La preuve en Lean 4

Les preuves dans [Proofs.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Proofs.lean) portent directement sur le snapshot charge (\`loadedDeployFlowCurrent\`, \`loadedDeployFlowTarget\`, \`loadedAppFlowTarget\`) :

- **Surete (1A)** : on definit la zone pre-quorum \`preQuorumZone\` (tout ce qui precede les hooks cryptographiques, y compris GitHub) et on applique le theoreme de coupe \`inv1A_of_cutSet\`. Comme toute arete qui sort de \`preQuorumZone\` porte un garde \`sigQuorum\` de seuil >= 2, aucun acteur unique \`[u]\` ne peut franchir la coupe.
- **Vivacite (1B)** : pour tout duo distinct \`u :: rest\` dans \`selectedOperators\`, \`sigQuorum_passes_of_subset_nodup\` prouve le passage du hook, puis \`canReachActorFree_sound\` prouve par \`decide\` que chaque cluster (\`lattiqa-tools\`, \`lattiqa-prod-eu\`, \`lattiqa-prod-us\`) est atteignable via les politiques IAM/EKS chargees du JSON.
- **Non-vacuite** : \`loaded_deployFlow_current_violates_1A\` exhibe l'attaque 1/1 de \`b0l0k\` sur la baseline actuelle, et [Mutants.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Mutants.lean) valide 5 mutants cassant 1A et 1 mutant (3/3) cassant 1B.

\`\`\`lean
theorem loaded_deployFlow_current_violates_1A :
    ¬ Inv1A_NoSingleUserProdDeploy loadedDeployFlowCurrent := by
  intro h1A
  have hreach : Reachable loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") :=
    canReachWithActors_sound loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") 5 (.ghUser "b0l0k")
      (Reachable.actor (by simp)) (by decide)
  exact h1A "b0l0k" ⟨"lattiqa-prod-eu", by decide, hreach⟩

theorem loaded_deployFlow_target_satisfies_1A :
    Inv1A_NoSingleUserProdDeploy loadedDeployFlowTarget :=
  inv1A_of_cutSet preQuorumZone loadedDeployFlowTarget
    (fun _ => rfl) (fun _ _ => rfl) (by decide)

theorem loaded_deployFlow_target_satisfies_1B :
    Inv1B_QuorumCanProdDeploy loadedDeployFlowTarget selectedOperators 2 := by
  ...
  rcases hc' with rfl | rfl | rfl
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-tools") 4 infraApplyWf hwf (by decide)
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-prod-eu") 4 infraApplyWf hwf (by decide)
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-prod-us") 4 infraApplyWf hwf (by decide)
\`\`\`
`
