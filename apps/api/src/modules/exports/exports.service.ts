import type { Block, BlockProperties, ExportFormat, ExportPageJsonData, Page } from '@conote/contracts';
import { BlockModel, toBlockDto, type BlockLean } from '../blocks/blocks.model.js';
import { sanitizeFileName, sanitizeImportedText } from '../imports/parsers/sanitize.js';
import { toPageDto } from '../pages/pages.model.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess } from '../permissions/permissions.service.js';

export type ExportPageResult =
  | {
      format: 'json';
      fileName: string;
      data: ExportPageJsonData;
    }
  | {
      format: 'markdown';
      fileName: string;
      markdown: string;
    };

const CALLOUT_TAG_MAP: Record<string, string> = {
  info: 'NOTE',
  tip: 'TIP',
  warning: 'WARNING',
  caution: 'CAUTION'
};

function sanitizeHeaderFileName(title: string, ext: string): string {
  const cleaned = sanitizeFileName(title, 'page')
    .replace(/[\r\n"';\\]/g, '_')
    .replace(/\s+/g, '-')
    .replace(/\.+$/, '');
  const base = cleaned.length > 0 ? cleaned.slice(0, 100) : 'page';
  return `${base}.${ext}`;
}

export function serializeBlocksToMarkdown(blocks: Block[]): string {
  if (blocks.length === 0) {
    return '';
  }

  const sections: string[] = [];
  let listCounter = 0;

  for (const block of blocks) {
    if (block.type === 'numbered_list') {
      listCounter += 1;
    } else {
      listCounter = 0;
    }

    const content = sanitizeImportedText(block.content);

    const p=block.properties;
    const rich=['toggle','table','columns','equation','bookmark','embed','image','file','page_link','toc','database_view'].includes(block.type);
    if(rich || p.inlineMarks?.length || p.indent || p.color) {
      const metadata=Buffer.from(JSON.stringify({type:block.type,content,properties:p})).toString('base64url');
      let fallback=content;
      if(block.type==='table' && p.grid?.length) {
        const rows=p.grid.map(r=>'| '+r.map(s=>s.replaceAll('|','\\|').replaceAll('\n',' ')).join(' | ')+' |');
        rows.splice(1,0,'| '+p.grid[0].map(()=> '---').join(' | ')+' |');
        fallback=rows.join('\n');
      }
      if(block.type==='toggle')fallback=[content,...p.children??[]].join('\n- ');
      if(block.type==='columns')fallback=[content,...p.columns?.flat()??[]].join('\n\n');
      if(block.type==='equation')fallback='$$\n'+content+'\n$$';
      if(block.type==='toc')fallback='[TOC]';
      if(block.type==='page_link')fallback='['+(content||'Page')+'](#/p/'+p.pageRef+')';
      if(block.type==='database_view')fallback='['+(content||'Database')+'](#/db/'+p.databaseId+')';
      if(p.url)fallback=(block.type==='image'?'!':'')+'['+(content||p.alt||p.url)+']('+p.url+')';
      else if(p.assetId)fallback=[p.fileName,p.alt,content].filter(Boolean).join(' · ');
      sections.push('<!--conote:'+metadata+'-->\n'+fallback.replaceAll('<!--/conote-->','')+'\n<!--/conote-->');
      continue;
    }
    switch (block.type) {
      case 'heading_1':
        sections.push(`# ${content}`);
        break;
      case 'heading_2':
        sections.push(`## ${content}`);
        break;
      case 'heading_3':
        sections.push(`### ${content}`);
        break;
      case 'bullet_list':
        sections.push(`- ${content}`);
        break;
      case 'numbered_list':
        sections.push(`${listCounter}. ${content}`);
        break;
      case 'checklist': {
        const checked = Boolean(block.properties?.checked);
        sections.push(`- [${checked ? 'x' : ' '}] ${content}`);
        break;
      }
      case 'code_block': {
        const rawLang =
          typeof block.properties?.language === 'string' ? block.properties.language : '';
        const lang = sanitizeImportedText(rawLang, 64).replace(/[`\r\n\s]/g, '');
        sections.push(`\`\`\`${lang}\n${content}\n\`\`\``);
        break;
      }
      case 'quote': {
        const quoted = content
          .split('\n')
          .map((line) => (line.length > 0 ? `> ${line}` : '>'))
          .join('\n');
        sections.push(quoted);
        break;
      }
      case 'callout': {
        const rawType =
          typeof block.properties?.calloutType === 'string' ? block.properties.calloutType : 'info';
        const tag = CALLOUT_TAG_MAP[rawType] ?? 'NOTE';
        const lines = content.split('\n');
        const body = lines.map((line) => `> ${line}`).join('\n');
        sections.push(`> [!${tag}]\n${body}`);
        break;
      }
      case 'divider':
        sections.push('---');
        break;
      case 'paragraph':
      default:
        sections.push(content);
        break;
    }
  }

  return `${sections.join('\n\n')}\n`;
}

export async function exportPage(
  pageId: string,
  userId: string,
  format: ExportFormat
): Promise<ExportPageResult> {
  const { page } = await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);

  const activeBlocks = await BlockModel.find({
    pageId: page._id,
    workspaceId: page.workspaceId,
    isDeleted: false
  })
    .sort({ orderKey: 1, _id: 1 })
    .lean<BlockLean[]>()
    .exec();

  const rawPageDto = toPageDto(page);
  const sanitizedPage: Page = {
    ...rawPageDto,
    title: sanitizeImportedText(rawPageDto.title, 200) || 'Untitled'
  };

  const sanitizedBlocks: Block[] = activeBlocks.map((rawBlock) => {
    const dto = toBlockDto(rawBlock);
    const props: BlockProperties = { ...(dto.properties ?? {}) };
    if (typeof props.language === 'string') {
      props.language = sanitizeImportedText(props.language, 64);
    }
    return {
      ...dto,
      content: dto.type === 'divider' ? '' : sanitizeImportedText(dto.content),
      properties: props
    };
  });

  if (format === 'markdown') {
    return {
      format: 'markdown',
      fileName: sanitizeHeaderFileName(sanitizedPage.title, 'md'),
      markdown: serializeBlocksToMarkdown(sanitizedBlocks)
    };
  }

  return {
    format: 'json',
    fileName: sanitizeHeaderFileName(sanitizedPage.title, 'json'),
    data: {
      page: sanitizedPage,
      blocks: sanitizedBlocks
    }
  };
}
