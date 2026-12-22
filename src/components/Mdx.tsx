import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { Children, isValidElement } from "react";
import { MDXRemote } from "next-mdx-remote/rsc";
import { TODO_PREFIX, isTodo } from "@/lib/todo";
import styles from "./Mdx.module.css";

/** First text in a node tree, to spot paragraphs that start with a TODO. */
function leadingText(node: ReactNode): string {
  const first = Children.toArray(node)[0];
  if (typeof first === "string") return first;
  if (isValidElement<{ children?: ReactNode }>(first)) return leadingText(first.props.children);
  return "";
}

/** Drop the "TODO(jason):" prefix from the first text child; the note's
 *  label replaces it visually. */
function stripTodo(node: ReactNode): ReactNode {
  const parts = Children.toArray(node);
  if (typeof parts[0] === "string") parts[0] = parts[0].replace(TODO_PREFIX, "").trimStart();
  return parts;
}

/** Visible "to be written" note for content Jason still has to supply. */
export function TodoNote({ children, as: Tag = "p" }: { children: ReactNode; as?: "p" | "li" | "span" }) {
  return (
    <Tag className={styles.todo}>
      <span className={`${styles.todoLabel} mono`}>To be written</span> {children}
    </Tag>
  );
}

/** Renders a frontmatter string, styling it as a TODO note if it is one. */
export function MaybeTodo({ text }: { text: string }) {
  if (!isTodo(text)) return <>{text}</>;
  return <TodoNote as="span">{text.replace(TODO_PREFIX, "").trimStart()}</TodoNote>;
}

const components = {
  p: ({ children, ...rest }: ComponentPropsWithoutRef<"p">) =>
    isTodo(leadingText(children)) ? <TodoNote>{stripTodo(children)}</TodoNote> : <p {...rest}>{children}</p>,
  li: ({ children, ...rest }: ComponentPropsWithoutRef<"li">) =>
    isTodo(leadingText(children)) ? (
      <TodoNote as="li">{stripTodo(children)}</TodoNote>
    ) : (
      <li {...rest}>{children}</li>
    ),
  a: ({ href = "", children, ...rest }: ComponentPropsWithoutRef<"a">) =>
    /^https?:\/\//.test(href) ? (
      <a href={href} target="_blank" rel="noopener" {...rest}>
        {children}
      </a>
    ) : (
      <a href={href} {...rest}>
        {children}
      </a>
    ),
};

/** Renders an MDX body (frontmatter already stripped) on the server. */
export function Mdx({ source }: { source: string }) {
  return (
    <div className={styles.prose}>
      <MDXRemote source={source} components={components} />
    </div>
  );
}
