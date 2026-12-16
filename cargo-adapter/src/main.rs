//! Offline inventory of local path dependencies. Never build the subject project.
mod syntax;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn relative(root: &Path, path: &str) -> Result<String> {
    Ok(Path::new(path)
        .canonicalize()?
        .strip_prefix(root)?
        .to_str()
        .ok_or("non-UTF8 path")?
        .replace('\\', "/"))
}

fn discover(root: &Path, manifests: Vec<PathBuf>) -> Result<Value> {
    let mut pending = manifests;
    let mut packages = BTreeMap::new();
    while let Some(manifest) = pending.pop() {
        let manifest = manifest.canonicalize()?;
        let key = relative(root, manifest.to_str().ok_or("invalid manifest path")?)?;
        if packages.contains_key(&key) {
            continue;
        }
        let output = Command::new("cargo")
            .args([
                "metadata",
                "--offline",
                "--format-version",
                "1",
                "--no-deps",
                "--manifest-path",
            ])
            .arg(&manifest)
            .output()?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).into_owned().into());
        }
        let metadata: Value = serde_json::from_slice(&output.stdout)?;
        for p in metadata["packages"].as_array().ok_or("missing packages")? {
            let path = relative(root, p["manifest_path"].as_str().ok_or("missing path")?)?;
            let mut deps = vec![];
            for d in p["dependencies"].as_array().ok_or("missing dependencies")? {
                let Some(dir) = d["path"].as_str() else {
                    continue;
                };
                let target = Path::new(dir).join("Cargo.toml");
                let to = relative(root, target.to_str().ok_or("invalid dependency path")?)?;
                pending.push(target);
                deps.push(
                    json!({"to":to,"kind":d["kind"].as_str().unwrap_or("normal"),
                    "optional":d["optional"],"target":d["target"],"rename":d["rename"]}),
                );
            }
            let mut sources = vec![];
            for target in p["targets"].as_array().ok_or("missing targets")? {
                sources.push(json!({"kind":target["kind"],"path":relative(root,target["src_path"].as_str().ok_or("missing source")?)?}));
            }
            packages.insert(
                path.clone(),
                json!({"manifest":path,"name":p["name"],"targets":sources,"dependencies":deps}),
            );
        }
        if !packages.contains_key(&key) && manifest != root.join("Cargo.toml") {
            return Err(format!("missing package for {key}").into());
        }
    }
    if packages.is_empty() {
        return Err("no packages".into());
    }
    Ok(json!(packages.into_values().collect::<Vec<_>>()))
}

fn main() -> Result<()> {
    let mut args = env::args().skip(1).peekable();
    match args.peek().map(String::as_str) {
        Some("--syntax") => return syntax::batch(),
        Some("--scip") => return syntax::scip(&args.nth(1).ok_or("missing SCIP file")?),
        _ => {}
    }
    let root = PathBuf::from(args.next().ok_or("expected project root")?).canonicalize()?;
    let mut manifests = vec![root.join("Cargo.toml")];
    manifests.extend(args.map(|p| root.join(p)));
    let mut catalog = BTreeMap::new();
    for entry in fs::read_dir(root.join("specifications/requirements"))? {
        let path = entry?.path();
        if path.extension().is_some_and(|s| s == "toml") {
            let file = relative(&root, path.to_str().ok_or("invalid catalog path")?)?;
            let data: toml::Value = toml::from_str(&fs::read_to_string(path)?)?;
            catalog.insert(file, data);
        }
    }
    println!(
        "{}",
        json!({"packages":discover(&root, manifests)?,"catalog":catalog})
    );
    Ok(())
}
