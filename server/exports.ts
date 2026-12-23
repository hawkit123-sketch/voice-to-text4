import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import type { ProjectRecord } from '../src/types.ts';

export function formatTimestampHuman(seconds: number): string {
  const safe = Math.max(0, Number(seconds) || 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTimestampSrt(seconds: number): string {
  const safe = Math.max(0, Number(seconds) || 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`;
}

function getSpeakerLabel(project: ProjectRecord, speakerId: string, speakerNumber: number): string {
  const found = project.speakers.find((s) => s.id === speakerId || s.speakerNumber === speakerNumber);
  return found?.label || `Speaker ${speakerNumber}`;
}

export function generateTranscriptTxt(project: ProjectRecord): string {
  const header = [
    `VoiceCraft Transcript`,
    `Project: ${project.title}`,
    `Source File: ${project.originalFilename}`,
    `Duration: ${formatTimestampHuman(project.duration)}`,
    project.detectedLanguage ? `Language: ${project.detectedLanguage}` : '',
    `Exported: ${new Date().toISOString().split('T')[0]}`,
    '',
    '---',
    '',
  ]
    .filter(Boolean)
    .join('\n');

  if (project.segments.length === 0) {
    return `${header}${project.fullTranscript || 'No transcript text available.'}\n`;
  }

  const lines = project.segments.map((seg) => {
    const label = getSpeakerLabel(project, seg.speakerId, seg.speakerNumber);
    const timeRange = `[${formatTimestampHuman(seg.start)} - ${formatTimestampHuman(seg.end)}]`;
    return `${timeRange} ${label}: ${seg.text}`;
  });

  return `${header}${lines.join('\n\n')}\n`;
}

export function generateTranscriptSrt(project: ProjectRecord): string {
  if (project.segments.length === 0) {
    const end = Math.max(2, project.duration || 5);
    return `1\n${formatTimestampSrt(0)} --> ${formatTimestampSrt(end)}\n${project.fullTranscript || ''}\n`;
  }

  return project.segments
    .map((seg, index) => {
      const label = getSpeakerLabel(project, seg.speakerId, seg.speakerNumber);
      const start = formatTimestampSrt(seg.start);
      const end = formatTimestampSrt(Math.max(seg.start + 0.4, seg.end));
      return `${index + 1}\n${start} --> ${end}\n${label}: ${seg.text}`;
    })
    .join('\n\n') + '\n';
}

export async function generateTranscriptDocx(project: ProjectRecord): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({
      text: project.title,
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 120 },
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: `Source: ${project.originalFilename}  |  Duration: ${formatTimestampHuman(project.duration)}${project.detectedLanguage ? `  |  Language: ${project.detectedLanguage}` : ''}`,
          color: '64748B',
          size: 20,
        }),
      ],
      spacing: { after: 280 },
    }),
  ];

  if (project.speakers.length > 0) {
    children.push(
      new Paragraph({
        text: 'Detected Speakers',
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 120, after: 100 },
      })
    );
    for (const sp of project.speakers) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${sp.label} (${sp.genderEstimate} voice)`, bold: true, size: 22 }),
            new TextRun({
              text: ` — ${sp.characteristics} (${sp.segmentCount} segments, ${formatTimestampHuman(sp.totalDuration)})`,
              size: 20,
              color: '475569',
            }),
          ],
          spacing: { after: 80 },
        })
      );
    }
  }

  children.push(
    new Paragraph({
      text: 'Transcript',
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 240, after: 120 },
    })
  );

  if (project.segments.length === 0) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: project.fullTranscript || 'No transcript text available.', size: 22 })],
      })
    );
  } else {
    for (const seg of project.segments) {
      const label = getSpeakerLabel(project, seg.speakerId, seg.speakerNumber);
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: `[${formatTimestampHuman(seg.start)} - ${formatTimestampHuman(seg.end)}] `,
              font: 'Courier New',
              size: 19,
              color: '6366F1',
            }),
            new TextRun({
              text: `${label}: `,
              bold: true,
              size: 22,
            }),
            new TextRun({
              text: seg.text,
              size: 22,
            }),
          ],
          spacing: { after: 140 },
        })
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {},
        children,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
