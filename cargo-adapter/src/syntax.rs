//! Per-file Rust syntax facts. Semantic identities are attached separately.
use crate::Result;
use proc_macro2::{LineColumn, Span};
use quote::ToTokens;
use serde_json::{Value, json};
use syn::{
    Attribute, Ident,
    spanned::Spanned,
    visit::{self, Visit},
};

fn location(p: LineColumn) -> Value {
    json!([p.line, p.column + 1])
}
#[derive(Default)]
struct Index {
    nodes: Vec<Value>,
    edges: Vec<Value>,
    stack: Vec<usize>,
}
impl Index {
    fn enter(&mut self, kind: &str, name: &str, span: Span, body: Span, attrs: &[Attribute]) {
        let id = self.nodes.len();
        let cfg: Vec<String> = attrs
            .iter()
            .filter(|a| a.path().is_ident("cfg") || a.path().is_ident("cfg_attr"))
            .map(|a| a.meta.to_token_stream().to_string())
            .collect();
        let test = attrs
            .iter()
            .any(|a| a.path().segments.last().is_some_and(|s| s.ident == "test"));
        self.nodes.push(json!({"kind":kind,"name":name,"at":location(span.start()),"start":location(body.start()),"end":location(body.end()),"parent":self.stack.last(),"cfg":cfg,"test":test}));
        self.stack.push(id);
    }
    fn relation(&mut self, kind: &str, id: &Ident) {
        if let Some(from) = self.stack.last() {
            self.edges.push(json!({"from":from,"kind":kind,"name":id.to_string(),"at":location(id.span().start())}));
        }
    }
}
macro_rules! named{
    ($method:ident,$item:ident,$kind:literal,$($path:ident).+) => {
        fn $method(&mut self,item:&'ast syn::$item){
            let ident=&item.$($path).+;
            self.enter($kind,&ident.to_string(),ident.span(),item.span(),&item.attrs);
            visit::$method(self,item);
            self.stack.pop();
        }
    }
}
impl<'ast> Visit<'ast> for Index {
    named!(visit_item_mod, ItemMod, "module", ident);
    named!(visit_item_fn, ItemFn, "function", sig.ident);
    named!(visit_item_struct, ItemStruct, "struct", ident);
    named!(visit_item_enum, ItemEnum, "enum", ident);
    named!(visit_item_type, ItemType, "type", ident);
    named!(visit_item_trait, ItemTrait, "trait", ident);
    named!(visit_impl_item_fn, ImplItemFn, "method", sig.ident);
    named!(visit_trait_item_fn, TraitItemFn, "method", sig.ident);
    named!(visit_item_const, ItemConst, "const", ident);
    named!(visit_item_static, ItemStatic, "static", ident);
    named!(visit_variant, Variant, "variant", ident);
    fn visit_item_impl(&mut self, item: &'ast syn::ItemImpl) {
        let ty = item.self_ty.to_token_stream().to_string();
        let name = if let Some((_, tr, _)) = &item.trait_ {
            format!("{} for {ty}", tr.to_token_stream())
        } else {
            ty
        };
        self.enter(
            "impl",
            &name,
            item.impl_token.span,
            item.span(),
            &item.attrs,
        );
        if let Some((None, tr, _)) = &item.trait_
            && let Some(segment) = tr.segments.last()
        {
            self.relation("implements", &segment.ident);
        }
        visit::visit_item_impl(self, item);
        self.stack.pop();
    }
    fn visit_type_path(&mut self, ty: &'ast syn::TypePath) {
        if let Some(s) = ty.path.segments.last() {
            self.relation("uses", &s.ident);
        }
        visit::visit_type_path(self, ty);
    }
    fn visit_expr_call(&mut self, call: &'ast syn::ExprCall) {
        if let syn::Expr::Path(p) = call.func.as_ref() {
            if let Some(s) = p.path.segments.last() {
                self.relation("calls", &s.ident);
            }
        } else if let Some(from) = self.stack.last() {
            self.edges.push(json!({"from":from,"kind":"calls","name":"<indirect>","at":location(call.span().start())}));
        }
        visit::visit_expr_call(self, call);
    }
    fn visit_expr_method_call(&mut self, call: &'ast syn::ExprMethodCall) {
        self.relation("calls", &call.method);
        visit::visit_expr_method_call(self, call);
    }
}
fn parse(text: &str) -> Value {
    match syn::parse_file(text) {
        Ok(file) => {
            let mut index = Index::default();
            index.visit_file(&file);
            json!({"nodes":index.nodes,"edges":index.edges})
        }
        Err(e) => json!({"error":e.to_string(),"at":location(e.span().start())}),
    }
}
pub fn batch() -> Result<()> {
    let files: Vec<String> = serde_json::from_reader(std::io::stdin())?;
    for text in files {
        println!("{}", parse(&text))
    }
    Ok(())
}

pub fn scip(path: &str) -> Result<()> {
    use protobuf::Message;
    let index = scip::types::Index::parse_from_reader(&mut std::fs::File::open(path)?)?;
    for doc in index.documents {
        let symbols: Vec<Value> = doc
            .occurrences
            .into_iter()
            .filter(|o| {
                !o.symbol.is_empty() && !o.symbol.starts_with("local ") && o.range.len() >= 3
            })
            .map(|o| json!([o.range[0], o.range[1], o.symbol_roles & 1, o.symbol]))
            .collect();
        println!(
            "{}",
            json!([doc.relative_path, doc.position_encoding.value(), symbols])
        );
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nested_and_conditional() {
        let data = parse(
            "mod inner { #[cfg(unix)] impl View for App { fn go(&self) { self.run(); f() } } }",
        );
        assert_eq!(data["nodes"][2]["parent"], 1);
        assert_eq!(data["nodes"][1]["cfg"][0], "cfg (unix)");
        assert_eq!(data["edges"][0]["kind"], "implements");
        let calls: Vec<_> = data["edges"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| e["kind"] == "calls")
            .map(|e| e["name"].as_str().unwrap())
            .collect();
        assert_eq!(calls, ["run", "f"]);
        assert!(parse("fn {")["error"].is_string());
    }
}
