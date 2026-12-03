export const TITLE = 'Lattiqa Infra : Vérification Formelle en Lean 4'

export const DEPLOY_FLOW_MERMAID = `flowchart LR
  subgraph gh_users["GitHub Operators"]
    gh_user_alice["alice"]
    gh_user_bob["bob"]
    gh_user_carol["carol"]
  end
  subgraph gh_infra["Lattiqa/lattiqa-infra · GitHub Actions"]
    verifier_github_actions_gh_tfplan_quorum_verifier{{"GATE 2/3: SignatureQuorum.lean<br/>(vérifie 2/3 sigs sur plan.json)"}}
    gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main["infra-apply-run.yml @ main"]
  end
  subgraph aws_tools["AWS Tools (lattiqa-tools)"]
    aws_role_474398633918_lattiqa_infra_tools_apply["IAM: lattiqa-infra-tools-apply"]
    k8s_grp_lattiqa_tools_lattiqa_infra_component_apply["K8s: component-apply"]
    prod_lattiqa_tools(["PROD EKS: lattiqa-tools"])
  end
  subgraph aws_eu["AWS Prod EU (lattiqa-prod-eu)"]
    aws_role_eu_acct_lattiqa_infra_eu_apply["IAM: lattiqa-infra-eu-apply"]
    k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply["K8s: component-apply"]
    prod_lattiqa_prod_eu(["PROD EKS: lattiqa-prod-eu"])
  end
  subgraph aws_us["AWS Prod US (lattiqa-prod-us)"]
    aws_role_us_acct_lattiqa_infra_us_apply["IAM: lattiqa-infra-us-apply"]
    k8s_grp_lattiqa_prod_us_lattiqa_infra_component_apply["K8s: component-apply"]
    prod_lattiqa_prod_us(["PROD EKS: lattiqa-prod-us"])
  end
  gh_user_alice -->|"sig_1, sig_2 (infra-apply.yml)"| verifier_github_actions_gh_tfplan_quorum_verifier
  gh_user_bob -->|"sig_1, sig_2 (infra-apply.yml)"| verifier_github_actions_gh_tfplan_quorum_verifier
  gh_user_carol -->|"sig_1, sig_2 (infra-apply.yml)"| verifier_github_actions_gh_tfplan_quorum_verifier
  verifier_github_actions_gh_tfplan_quorum_verifier ==>|"2/3 sigs valides"| gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main
  gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main -->|"OIDC AssumeRole"| aws_role_474398633918_lattiqa_infra_tools_apply
  gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main -->|"OIDC AssumeRole"| aws_role_eu_acct_lattiqa_infra_eu_apply
  gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main -->|"OIDC AssumeRole"| aws_role_us_acct_lattiqa_infra_us_apply
  aws_role_474398633918_lattiqa_infra_tools_apply -->|"eks_access_entry"| k8s_grp_lattiqa_tools_lattiqa_infra_component_apply
  aws_role_eu_acct_lattiqa_infra_eu_apply -->|"eks_access_entry"| k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply
  aws_role_us_acct_lattiqa_infra_us_apply -->|"eks_access_entry"| k8s_grp_lattiqa_prod_us_lattiqa_infra_component_apply
  k8s_grp_lattiqa_tools_lattiqa_infra_component_apply -->|"ClusterRoleBinding"| prod_lattiqa_tools
  k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply -->|"ClusterRoleBinding"| prod_lattiqa_prod_eu
  k8s_grp_lattiqa_prod_us_lattiqa_infra_component_apply -->|"ClusterRoleBinding"| prod_lattiqa_prod_us
  classDef gate fill:#16a34a22,stroke:#16a34a,stroke-width:3px
  classDef prod fill:#ca8a041a,stroke:#ca8a04,stroke-width:2px
  class verifier_github_actions_gh_tfplan_quorum_verifier gate
  class prod_lattiqa_tools,prod_lattiqa_prod_eu,prod_lattiqa_prod_us prod`

export const ASSUMPTIONS_TREE_MERMAID = `flowchart TD
  root_tcb["DeploymentFlowTrust<br/>7 feuilles utilisées par la preuve Lean 4"]
  root_tcb --> crypto_trust
  root_tcb --> gh_actions_trust
  root_tcb --> aws_trust
  root_tcb --> app_isolation
  root_tcb --> extractor_trust
  crypto_trust["1. CryptoTrust<br/>Clés et signatures"]
  crypto_trust --> sig_unforgeable
  crypto_trust --> pub_keys_authentic
  sig_unforgeable["sigUnforgeable<br/>Impossible de forger<br/>la signature d'un autre"]
  pub_keys_authentic["pubKeysAuthentic<br/>Les clés de quorum-pubkeys.json<br/>appartiennent bien à A, B, C"]
  gh_actions_trust["2. GithubActionsTrust<br/>Workflow infra-apply.yml + main"]
  gh_actions_trust --> gh_runs_verifier
  gh_runs_verifier["ghActionsRunsSigVerifier<br/>Exécute SignatureQuorum (Lean 4)<br/>avant OIDC + main protégé (2 revues)"]
  aws_trust["3. AwsControlPlaneTrust<br/>Exécution AWS & EKS"]
  aws_trust --> aws_iam_rbac
  aws_trust --> cedar_gap
  aws_iam_rbac["awsEnforcesIamAndRbac<br/>STS valide OIDC, IAM les<br/>policies et EKS le RBAC"]
  cedar_gap["noAwsOutOfBandBypass<br/>TEMPORAIRE (avant Cedar) :<br/>pas d'accès Console/API direct"]
  app_isolation["4. AppIsolationTrust<br/>Isolation lattiqa-delivery"]
  app_isolation --> app_no_sub
  app_no_sub["appCannotSubstituteInfra<br/>Les déploiements clients ArgoCD<br/>ne touchent pas l'infra AWS/EKS"]
  extractor_trust["5. ExtractorTrust<br/>Import Terraform -> Lean 4"]
  extractor_trust --> tf_loader_sound
  tf_loader_sound["tfAndLoaderSound<br/>terraform show -json + TfLoader<br/>couvrent tous les accès prod"]`

export const GOVERNANCE_BYPASS_MERMAID = `flowchart LR
  subgraph gh_users["GitHub Operators"]
    gh_user_alice["alice"]
    gh_user_bob["bob"]
    gh_user_carol["carol"]
    gh_user_b0l0k["b0l0k (admin bypass illustratif)"]
  end
  subgraph gh_infra["Lattiqa/lattiqa-infra · Git & Workflow"]
    git_main["Git: main (PR 2/3)"]
    verifier{{"GATE 2/3: SignatureQuorum.lean"}}
    wf_apply["infra-apply-run.yml @ main"]
  end
  subgraph tcb_mutable["Artefacts TCB Mutables (statut calculé par Lean)"]
    tcb_ruleset{{"WEAK LINK (b0l0k): GitHub Ruleset (main)"}}
    tcb_pubkeys{{"CASCADED: config/quorum-pubkeys.json"}}
    tcb_wf{{"CASCADED: infra-apply-run.yml"}}
    tcb_ci{{"CASCADED: lattiqa-verify CI & Fixtures"}}
    tcb_iam{{"CASCADED: IAM OIDC Trust Policies"}}
    tcb_scp{{"CASCADED: AWS Org SCP / Cedar"}}
    tcb_argo{{"CASCADED: ArgoCD Quorum Hook"}}
  end
  subgraph tcb_roots["Racines Irréductibles (Axiomes externes, degré entrant = 0)"]
    root_crypto(["ROOT AXIOM: Ed25519 + Custody clés A/B/C"])
    root_gh(["ROOT AXIOM: GitHub SaaS Ruleset & OIDC Kernel"])
    root_aws(["ROOT AXIOM: AWS STS / IAM / EKS Kernel"])
  end
  gh_user_b0l0k -.->|"[Gov] admin bypass (1/1)"| tcb_ruleset
  gh_user_alice -->|"PR 2/3"| git_main
  gh_user_bob -->|"PR 2/3"| git_main
  gh_user_carol -->|"PR 2/3"| git_main
  tcb_ruleset ==>|"[Breach] contourne PR 2/3"| git_main
  git_main -.->|"[Gov] commit main"| tcb_pubkeys
  git_main -.->|"[Gov] commit main"| tcb_wf
  git_main -.->|"[Gov] commit main"| tcb_ci
  tcb_pubkeys ==>|"[Breach] remplace clés"| wf_apply
  tcb_wf ==>|"[Breach] retire vérif"| wf_apply
  tcb_ci ==>|"[Breach] altère CI"| wf_apply
  verifier ==>|"2/3 sigs valides"| wf_apply
  wf_apply -.->|"[Gov] Terraform"| tcb_iam
  wf_apply -.->|"[Gov] Terraform"| tcb_scp
  wf_apply -.->|"[Gov] Terraform"| tcb_argo
  classDef gate fill:#f0fdf4,stroke:#16a34a,stroke-width:3px,color:#14532d
  classDef tcbWeakPrimary fill:#fef2f2,stroke:#dc2626,stroke-width:4px,color:#7f1d1d
  classDef tcbWeakCascaded fill:#fffbeb,stroke:#d97706,stroke-width:3px,stroke-dasharray:5 5,color:#78350f
  classDef tcbRoot fill:#eef2ff,stroke:#4338ca,stroke-width:2px,stroke-dasharray:3 3,color:#1e1b4b
  class verifier gate
  class tcb_ruleset tcbWeakPrimary
  class tcb_pubkeys,tcb_wf,tcb_ci,tcb_iam,tcb_scp,tcb_argo tcbWeakCascaded
  class root_crypto,root_gh,root_aws tcbRoot`

export const GOVERNANCE_TARGET_MERMAID = `flowchart LR
  subgraph gh_users["GitHub Operators"]
    gh_user_alice["alice"]
    gh_user_bob["bob"]
    gh_user_carol["carol"]
  end
  subgraph gh_infra["Lattiqa/lattiqa-infra · Git & Workflow"]
    git_main["Git: main (PR 2/3)"]
    verifier{{"GATE 2/3: SignatureQuorum.lean"}}
    wf_apply["infra-apply-run.yml @ main"]
  end
  subgraph tcb_mutable["Artefacts TCB Mutables (cible durcie — Inv2 prouvé)"]
    tcb_ruleset{{"PROTECTED: GitHub Ruleset (main)"}}
    tcb_pubkeys{{"PROTECTED: config/quorum-pubkeys.json"}}
    tcb_wf{{"PROTECTED: infra-apply-run.yml"}}
    tcb_ci{{"PROTECTED: lattiqa-verify CI & Fixtures"}}
    tcb_iam{{"PROTECTED: IAM OIDC Trust Policies"}}
    tcb_scp{{"PROTECTED: AWS Org SCP / Cedar"}}
    tcb_argo{{"PROTECTED: ArgoCD Quorum Hook"}}
  end
  subgraph tcb_roots["Racines Irréductibles (Axiomes externes, degré entrant = 0)"]
    root_crypto(["ROOT AXIOM: Ed25519 + Custody clés A/B/C"])
    root_gh(["ROOT AXIOM: GitHub SaaS Ruleset & OIDC Kernel"])
    root_aws(["ROOT AXIOM: AWS STS / IAM / EKS Kernel"])
  end
  gh_user_alice -->|"PR 2/3"| git_main
  gh_user_bob -->|"PR 2/3"| git_main
  gh_user_carol -->|"PR 2/3"| git_main
  gh_user_alice -->|"sig_1, sig_2"| verifier
  gh_user_bob -->|"sig_1, sig_2"| verifier
  gh_user_carol -->|"sig_1, sig_2"| verifier
  verifier ==>|"2/3 sigs valides"| wf_apply
  wf_apply -.->|"[Gov] TF auto-gouverné 2/3"| tcb_ruleset
  wf_apply -.->|"[Gov] Terraform"| tcb_iam
  wf_apply -.->|"[Gov] Terraform"| tcb_scp
  wf_apply -.->|"[Gov] Terraform"| tcb_argo
  git_main -.->|"[Gov] commit main"| tcb_pubkeys
  git_main -.->|"[Gov] commit main"| tcb_wf
  git_main -.->|"[Gov] commit main"| tcb_ci
  classDef gate fill:#f0fdf4,stroke:#16a34a,stroke-width:3px,color:#14532d
  classDef tcbProtected fill:#f0fdf4,stroke:#16a34a,stroke-width:2.5px,color:#14532d
  classDef tcbRoot fill:#eef2ff,stroke:#4338ca,stroke-width:2px,stroke-dasharray:3 3,color:#1e1b4b
  class verifier gate
  class tcb_ruleset,tcb_pubkeys,tcb_wf,tcb_ci,tcb_iam,tcb_scp,tcb_argo tcbProtected
  class root_crypto,root_gh,root_aws tcbRoot`

export const REPO_URL = 'https://github.com/Th0rgal/lattiqa-infra-formal'
export const COMMIT = '636c163'

export const RAW_MARKDOWN = `# ${TITLE}

Commit vérifié : [\`${COMMIT}\`](${REPO_URL}/tree/${COMMIT}) (71 théorèmes vérifiés via \`turbo-lean\`, 0 sorry, \`--check-snapshot\` OK).

## Architecture en deux bibliothèques

- **\`InfraSpec/\`** : librairie générique réutilisable (\`Model\`, \`Invariants\`, \`QuorumVerifier\`, \`Dsl\`, \`Reachability\`, \`Assumptions\`, \`Governance\`, \`Loaders/*\`).
- **\`Lattiqa/\`** : threat model spécifique à Lattiqa (\`Config\`, \`LoadedSnapshot\`, \`AssumptionsTree\`, \`Proofs\`, \`Governance\`, \`Mutants\`).

## Périmètre et flow de signature (A, B, C)

Cette preuve porte sur le **déploiement Terraform** (\`lattiqa-infra\`, sans ArgoCD) pour \`lattiqa-tools\`, \`lattiqa-prod-eu\` et \`lattiqa-prod-us\` :
1. **Plan** : la GitHub Action \`infra-plan.yml\` (workflow « Infra · Plan ») sauvegarde le plan Terraform et son reçu \`plan.json\` (\`stack\`, \`revision\`, \`runId\`, \`runAttempt\`, \`planSha256\`).
2. **Signatures** : 2 opérateurs parmi \`alice\`, \`bob\`, \`carol\` signent localement ce reçu avec \`ssh-keygen -Y sign -n lattiqa-tfplan\`.
3. **Apply** : un opérateur lance la GitHub Action \`infra-apply.yml\` (\`workflow_dispatch\`) avec \`sig_1\` et \`sig_2\` ; le workflow vérifie les 2 signatures distinctes via \`InfraSpec/QuorumVerifier.lean\` (clés publiques dans \`config/quorum-pubkeys.json\` sur \`main\`) avant d'assumer le rôle AWS via OIDC.

## 1. Construction du modèle

- **Sources** : \`terraform show -json\` ([TfLoader.lean](${REPO_URL}/blob/${COMMIT}/InfraSpec/Loaders/TfLoader.lean)), \`gh-gates-current.json\` ([GhLoader.lean](${REPO_URL}/blob/${COMMIT}/InfraSpec/Loaders/GhLoader.lean)), et patch 2/3 ([Lattiqa/Config.lean](${REPO_URL}/blob/${COMMIT}/Lattiqa/Config.lean)).
- **Snapshot** : \`turbo-lean build && .lake/build/bin/lattiqa-verify --emit-snapshot\` génère [Lattiqa/LoadedSnapshot.lean](${REPO_URL}/blob/${COMMIT}/Lattiqa/LoadedSnapshot.lean) et [LOADED_MODEL_REVIEW.md](${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md).

\`\`\`mermaid
${DEPLOY_FLOW_MERMAID}
\`\`\`

*Vert = barrière 2/3 obligatoire (vérifiée dans \`infra-apply.yml\` avant OIDC).*

## 2. Spécification cible

- **1A** : \`Inv1A_NoSingleUserProdDeploy\` (un utilisateur seul ne peut pas déployer en prod).
- **1B** : \`Inv1B_QuorumCanProdDeploy\` (2 opérateurs sur 3 peuvent déployer sur les 3 clusters).

## 3. Hypothèses

\`\`\`mermaid
${ASSUMPTIONS_TREE_MERMAID}
\`\`\`

## 4. Méta-gouvernance : protéger les hypothèses elles-mêmes (\`Inv2\`)

Modèle de conception déclaratif (en attendant l'export live des rulesets et admins GitHub dans \`fixtures/gh-gates-current.json\`) :

- **\`InfraSpec/Governance.lean\`** : modélise les artefacts TCB (\`mutable\` vs \`root\` irréductible sans arête entrante), la fermeture par compromission (\`sys.close\`), l'évolution \`Evolves\`, l'invariant \`Inv2_NoSingleUserTcbMutation\` + \`inv1A_robust\` (aucun acteur seul ne peut modifier un artefact TCB ni contourner \`Inv1A\` par ce biais ; les mutations approuvées à 2/3 sont hors périmètre) et le classifieur certifié \`classifyTcb\`.
- **\`Lattiqa/Governance.lean\`** : contrôles structurels sur les 7 feuilles (\`ungoverned = []\`, \`unanchored = []\`, \`rootsIrreducible = true\`), contre-exemple de bypass admin 1/1 sur \`main-ruleset\` (invisible pour \`Inv1A\`, réfuté par \`Inv2\`), cible durcie certifiée (\`govTarget_all_mutable_protected\`) et témoin d'autorisation 2/3 pour modifier l'artefact de clés (\`govTarget_quorum_can_rotate_keys\`).

## 5. La preuve en Lean 4 (justification de l'agent)

Voir [Lattiqa/Proofs.lean](${REPO_URL}/blob/${COMMIT}/Lattiqa/Proofs.lean), [Lattiqa/Governance.lean](${REPO_URL}/blob/${COMMIT}/Lattiqa/Governance.lean) et [InfraSpec/Assumptions.lean](${REPO_URL}/blob/${COMMIT}/InfraSpec/Assumptions.lean).
`
