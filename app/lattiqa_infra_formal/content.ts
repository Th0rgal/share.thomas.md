export const TITLE = 'Lattiqa Infra : Vérification Formelle en Lean 4'

export const DEPLOY_FLOW_MERMAID = `flowchart LR
  subgraph gh_users["GitHub Operators"]
    gh_user_alice["alice"]
    gh_user_bob["bob"]
    gh_user_carol["carol"]
  end
  subgraph gh_infra["Lattiqa/lattiqa-infra · GitHub Actions"]
    verifier_github_actions_gh_tfplan_quorum_verifier("GATE 2/3<br/>SignatureQuorum.lean<br/>2/3 sigs sur plan.json")
    gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main["infra-apply-run.yml<br/>@ refs/heads/main"]
  end
  subgraph aws_tools["AWS Tools · lattiqa-tools"]
    aws_role_474398633918_lattiqa_infra_tools_apply["IAM Role<br/>lattiqa-infra-tools-apply"]
    k8s_grp_lattiqa_tools_lattiqa_infra_component_apply["K8s Group<br/>component-apply"]
    prod_lattiqa_tools(["PROD EKS<br/>lattiqa-tools"])
  end
  subgraph aws_eu["AWS Prod EU · lattiqa-prod-eu"]
    aws_role_eu_acct_lattiqa_infra_eu_apply["IAM Role<br/>lattiqa-infra-eu-apply"]
    k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply["K8s Group<br/>component-apply"]
    prod_lattiqa_prod_eu(["PROD EKS<br/>lattiqa-prod-eu"])
  end
  subgraph aws_us["AWS Prod US · lattiqa-prod-us"]
    aws_role_us_acct_lattiqa_infra_us_apply["IAM Role<br/>lattiqa-infra-us-apply"]
    k8s_grp_lattiqa_prod_us_lattiqa_infra_component_apply["K8s Group<br/>component-apply"]
    prod_lattiqa_prod_us(["PROD EKS<br/>lattiqa-prod-us"])
  end
  gh_user_alice -->|"sig_1, sig_2"| verifier_github_actions_gh_tfplan_quorum_verifier
  gh_user_bob -->|"sig_1, sig_2"| verifier_github_actions_gh_tfplan_quorum_verifier
  gh_user_carol -->|"sig_1, sig_2"| verifier_github_actions_gh_tfplan_quorum_verifier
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

export const GOVERNANCE_REPORT_MERMAID = `flowchart LR
  admin["Admin GitHub seul<br/>(bypass 1/1)"]

  subgraph meta["Méta-données des hypothèses"]
    ruleset("Ruleset GitHub (main)<br/>PROBLÈME : modifiable seul")
    pubkeys("config/quorum-pubkeys.json<br/>compromis par cascade")
    wf("infra-apply-run.yml<br/>compromis par cascade")
    aws("IAM OIDC & SCP Cedar<br/>compromis par cascade")
  end

  prod(["Déploiement PROD<br/>(Inv1A contourné)"])

  subgraph roots["Racines externes (hors périmètre)"]
    root_crypto(["Ed25519 + clés physiques A/B/C"])
    root_saas(["Noyaux GitHub & AWS"])
  end

  admin -->|"1. modifie ruleset"| ruleset
  ruleset -->|"2. pousse sur main"| pubkeys
  ruleset -->|"2. pousse sur main"| wf
  pubkeys -->|"3. fausses clés 2/3"| prod
  wf -->|"3. retire la vérif"| prod
  wf -.->|"via Terraform"| aws
  aws -.-> prod

  classDef weak fill:#fef2f2,stroke:#dc2626,stroke-width:3px,color:#7f1d1d
  classDef cascade fill:#fffbeb,stroke:#d97706,stroke-width:2px,stroke-dasharray:5 5,color:#78350f
  classDef root fill:#f8fafc,stroke:#64748b,stroke-width:1.5px,stroke-dasharray:3 3,color:#334155
  class ruleset,prod weak
  class pubkeys,wf,aws cascade
  class root_crypto,root_saas root`

export const ARCHITECTURE_OVERVIEW_MERMAID = `flowchart LR
  subgraph inputs["1. Entrées projet"]
    data["Exports JSON (fixtures)<br/>Terraform · GitHub gates · Delivery"]
    tm["Threat model<br/>cibles · attaquant · patch 2/3"]
  end

  subgraph lib["2. Socle InfraSpec/"]
    loaders["Loaders JSON<br/>Tf · Gh · Delivery"]
    specs["SPECS (Invariants.lean)<br/>Inv1A (sûreté) · Inv1B (vivacité)"]
    metaspecs["MÉTA-SPECS (Governance.lean)<br/>Inv2 · Dominated · sys.close"]
  end

  subgraph inst["3. Instance Lattiqa/ + Main.lean"]
    snap["Modèle chargé<br/>Config + LoadedSnapshot<br/>(--check-snapshot)"]
    proofs["Preuves du modèle<br/>Actuel : 1A réfuté<br/>Cible 2/3 : 1A/1B + 6 mutants"]
    real["Corollaire réel (1A)<br/>sous 7 hypothèses (TrustLeaf)"]
    meta["Méta-audit déclaratif (Inv2)<br/>Bypass 1/1 : ÉCHEC (cascade)<br/>Cible 2/3 : prouvé"]
  end

  data --> loaders
  loaders --> snap
  tm --> snap
  snap --> proofs
  specs --> proofs
  proofs --> real
  real -.->|"7 hypothèses (TrustLeaf)"| meta
  metaspecs --> meta

  classDef input fill:#f8fafc,stroke:#64748b,stroke-width:1.5px,color:#1e293b
  classDef libCore fill:#eff6ff,stroke:#2563eb,stroke-width:2px,color:#1e3a8a
  classDef specNode fill:#f0fdf4,stroke:#16a34a,stroke-width:2.5px,color:#14532d
  classDef hypNode fill:#eef2ff,stroke:#4f46e5,stroke-width:2px,stroke-dasharray:4 4,color:#312e81
  classDef metaSpec fill:#fffbeb,stroke:#d97706,stroke-width:2.5px,color:#78350f
  classDef metaFail fill:#fef2f2,stroke:#dc2626,stroke-width:2.5px,color:#7f1d1d

  class data,tm input
  class loaders,snap libCore
  class specs,proofs specNode
  class real hypNode
  class metaspecs metaSpec
  class meta metaFail`

export const REPO_URL = 'https://github.com/Th0rgal/lattiqa-infra-formal'
export const COMMIT = 'a298396'

export const RAW_MARKDOWN = `# ${TITLE}

Commit vérifié : [\`${COMMIT}\`](${REPO_URL}/tree/${COMMIT}) (74 théorèmes vérifiés via \`turbo-lean\`, 0 sorry, \`--check-snapshot\` OK).

## Architecture en deux bibliothèques

- **\`InfraSpec/\`** : librairie générique réutilisable (\`Model\`, \`Invariants\`, \`QuorumVerifier\`, \`Dsl\`, \`Reachability\`, \`Assumptions\`, \`Governance\`, \`Loaders/*\`).
- **\`Lattiqa/\`** : threat model spécifique à Lattiqa (\`Config\`, \`LoadedSnapshot\`, \`Assumptions\`, \`Proofs\`, \`Mutants\`).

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

## 3. Hypothèses (supposées vraies à un instant t)

\`\`\`mermaid
${ASSUMPTIONS_TREE_MERMAID}
\`\`\`

## 4. La preuve en Lean 4 (justification de l'agent)

Voir [Lattiqa/Proofs.lean](${REPO_URL}/blob/${COMMIT}/Lattiqa/Proofs.lean) et [InfraSpec/Assumptions.lean](${REPO_URL}/blob/${COMMIT}/InfraSpec/Assumptions.lean).

## 5. Méta-spécifications : auditer les hypothèses (rapport de l'agent — non prouvé)

Les méta-spécifications ([InfraSpec/Governance.lean](${REPO_URL}/blob/${COMMIT}/InfraSpec/Governance.lean), [Lattiqa/Assumptions.lean](${REPO_URL}/blob/${COMMIT}/Lattiqa/Assumptions.lean)) vérifient si les hypothèses ne se cassent pas entre elles et si modifier une hypothèse est au moins aussi difficile que de déployer en prod (\`Inv2\`) :
- **Point faible modélisé (rouge)** : si un admin GitHub seul peut modifier le \`ruleset\` de \`main\`, \`Inv1A\` reste vert mais \`Inv2\` échoue (\`govBypass_violates_inv2\`). Scénario : admin seul → modifie le ruleset \`main\` → remplace \`config/quorum-pubkeys.json\` ou retire la vérif de \`infra-apply-run.yml\` → obtient un token OIDC valide → déploie en prod.
- **Donnée manquante** : les vrais \`rulesets\`, \`bypass_actors\` et admins de \`Lattiqa/lattiqa-infra\` ne sont pas encore exportés dans \`fixtures/gh-gates-current.json\`.
- **Cible vérifiée** : si le ruleset de \`main\` passe sous Terraform 2/3 sans bypass admin, \`Inv2\` passe (\`Lattiqa/Assumptions.lean\`).

## 6. Architecture du projet et réutilisation

- **Socle commun (\`InfraSpec/\`) + CLI (\`Main.lean\`)** : cœur de preuve agnostique (\`Model\`, \`Invariants\`, \`Reachability\`, \`QuorumVerifier\`, \`Assumptions\`, \`Governance\`, \`TfLoader\`, \`GhLoader\`) ; les wrappers d'export/rendu (\`SnapshotExport\`, \`Visualize\`, \`DeliveryLoader\`, \`DiffTests\`) et \`Main.lean\` gardent des adaptations Lattiqa à paramétrer pour un autre projet.
- **Sources** : génération déterministe depuis les fixtures locales (\`--check-snapshot\`, validation stricte sur la syntaxe IAM gérée) + éléments déclaratifs (\`Config.lean\`, \`Main.lean\`, droits de gouvernance dans \`Assumptions.lean\`).
- **Preuves & méta-audit** : \`Inv1A\` réfuté sur l'actuel, \`Inv1A\`/\`Inv1B\` + 6 mutants prouvés sur la cible 2/3, corollaire réel sous 7 hypothèses (\`TrustLeaf\`), et méta-audit déclaratif (\`Inv2\` + \`sys.close\`, \`Dominated\` défini en générique mais non instancié).
- **Réutilisation (4 étapes)** : exporter les JSON, formaliser le threat model (1 page), instancier le dossier projet (en étendant \`Principal\`/\`Guard\`/loaders hors stack Terraform+GitHub+AWS/EKS), puis exécuter \`lake build\` / \`turbo-lean ci-verify\` + \`--check-snapshot\`.
`
