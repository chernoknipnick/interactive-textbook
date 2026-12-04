import {format} from "prettier/standalone";
import java from "prettier-plugin-java";
export function formatJava(code) {
  return format(code, {parser:"java", plugins:[java], tabWidth:4, endOfLine:"lf"});
}
