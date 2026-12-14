// Выгружает диалог Claude Code в Markdown: только сообщения автора и ответы AI.
// Запуск: node scripts/export-ai-history.mjs <сессия.jsonl> [слово-для-скрытия ...]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';

const [file, ...secrets] = process.argv.slice(2);
if (!file) throw new Error('Укажите путь к файлу сессии .jsonl');

const clean = (text) => {
  let result = text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<\/?pasted_content[^>]*>/g, '')
    .replaceAll(homedir(), '~').replace(new RegExp(`${userInfo().username}(?!\\w)`, 'g'), 'user')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email скрыт]');
  for (const secret of secrets) result = result.replaceAll(secret, '[другой проект]');
  return result.trim();
};

const parts = [];
for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
  const { type, message, isSidechain, isMeta } = JSON.parse(line);
  if ((type !== 'user' && type !== 'assistant') || isSidechain || isMeta) continue;
  const blocks = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;
  const text = clean(blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n'));
  if (!text) continue;
  const author = type === 'user' ? 'Автор' : 'AI';
  if (parts.at(-1)?.author === author) parts.at(-1).text += `\n\n${text}`;
  else parts.push({ author, text });
}
mkdirSync('ai-history', { recursive: true });
writeFileSync('ai-history/01-dialog.md', [
  '# Диалог с Claude Code', '',
  'Сообщения автора и ответы AI по порядку. Вывод команд и внутренние рассуждения модели не включены, личные данные скрыты.',
  ...parts.map((p) => `\n---\n\n**${p.author}:**\n\n${p.text}`), '',
].join('\n'));
console.log(`Сообщений: ${parts.length}`);
