/* The Java language mode and editor workers are served from the pinned local package. */
async function createJavaEditor(host) {
  const vs=new URL("./vendor/vs/", document.baseURI).href;
  await new Promise((resolve, reject) => {
    const loader = document.createElement("script");
    loader.src = vs+"loader.js";
    loader.onload = resolve;
    loader.onerror = () => reject(new Error("Редактор не загрузился. В папке стенда выполните npm ci и обновите страницу."));
    document.head.append(loader);
  });
  window.MonacoEnvironment = {getWorkerUrl:()=>vs+"base/worker/workerMain.js"};
  window.require.config({paths:{vs:vs.slice(0,-1)}, "vs/nls":{availableLanguages:{"*":"ru"}}});
  await new Promise((resolve,reject) => window.require(["vs/editor/editor.main"],resolve,reject));
  const model = monaco.editor.createModel("", "java", monaco.Uri.parse("file:///Main.java"));
  const editor = monaco.editor.create(host, {
    model, theme:"vs-dark", automaticLayout:true, readOnly:true, ariaLabel:"Код Java, Main.java",
    fontSize:16, lineHeight:25, fontFamily:"Consolas, 'Courier New', monospace",
    minimap:{enabled:false}, scrollBeyondLastLine:false, padding:{top:16,bottom:16},
    fixedOverflowWidgets:false, folding:true, tabSize:4, insertSpaces:true,
    detectIndentation:false, autoIndent:"full", bracketPairColorization:{enabled:true},
    pasteAs:{enabled:false}, quickSuggestions:true, wordBasedSuggestions:"currentDocument", accessibilitySupport:"auto"
  });
  model.updateOptions({tabSize:4,insertSpaces:true});
  const snippets = [
    ["sout","System.out.println(${1:value});","Вывести строку"],
    ["ifelse","if (${1:condition}) {\n\t${2}\n} else {\n\t${3}\n}","Условие с двумя ветвями"],
    ["fori","for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t${3}\n}","Цикл со счётчиком"]
  ];
  monaco.languages.registerCompletionItemProvider("java", {
    provideCompletionItems(doc,position) {
      const word=doc.getWordUntilPosition(position);
      const range=new monaco.Range(position.lineNumber,word.startColumn,position.lineNumber,word.endColumn);
      return {suggestions:snippets.map(([label,insertText,detail])=>({
        label, detail, insertText, range, kind:monaco.languages.CompletionItemKind.Snippet,
        insertTextRules:monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
      }))};
    }
  });
  return editor;
}
