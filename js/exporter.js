// Session archive exporter (Markdown & plain text)

function formatTime(ts) {
  if (!ts) return '';
  let d = null;
  if (typeof ts === 'number') d = new Date(ts);
  else if (typeof ts?.toDate === 'function') d = ts.toDate();
  else if (typeof ts?.seconds === 'number') d = new Date(ts.seconds * 1000);
  else if (typeof ts === 'string') d = new Date(ts);
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ko-KR');
}

function outcomeKorean(tier) {
  if (tier === 'success') return '완전 성공 (10+)';
  if (tier === 'partial') return '부분 성공 (7-9)';
  if (tier === 'miss') return '실패 (6- · XP +1)';
  return '';
}

function filterMessages(messages, isGm, currentUid) {
  return (messages || []).filter((m) => {
    if (!m.isSecret) return true;
    if (isGm) return true;
    return currentUid && m.senderUid === currentUid;
  });
}

export function buildSessionMarkdown(snapshot, isGm = false, currentUid = null) {
  const s = snapshot.session || {};
  const lines = [];
  lines.push(`# ${s.title || 'TRPG 세션 기록'}`);
  lines.push('');
  lines.push(`- **방 코드:** \`${s.code || s.id || '-'}\``);
  lines.push(`- **룰셋:** ${s.ruleset || 'dungeon_world'}`);
  lines.push(`- **내보내기 시각:** ${new Date().toLocaleString('ko-KR')}`);
  lines.push('');

  if (Array.isArray(snapshot.members) && snapshot.members.length > 0) {
    lines.push('## 참가자');
    for (const mem of snapshot.members) {
      lines.push(`- **${mem.nickname || '익명'}** (${mem.role === 'gm' ? 'GM' : '플레이어'})`);
    }
    lines.push('');
  }

  if (Array.isArray(snapshot.characters) && snapshot.characters.length > 0) {
    lines.push('## 캐릭터 시트 요약');
    for (const c of snapshot.characters) {
      lines.push(`### ${c.name || '이름 없음'} (${c.className || c.classId || '-'} · Lv.${c.level || 1})`);
      lines.push(`- HP: ${c.hp ?? 0}/${c.maxHp ?? 0} | 장갑: ${c.armor ?? 0} | 피해: ${c.damageDie || '1d6'} | XP: ${c.xp ?? 0}`);
      if (c.stats) {
        lines.push(`- 능력치: STR ${c.stats.STR} / DEX ${c.stats.DEX} / CON ${c.stats.CON} / INT ${c.stats.INT} / WIS ${c.stats.WIS} / CHA ${c.stats.CHA}`);
      }
      if (c.bonds) lines.push(`- 인연: ${String(c.bonds).replace(/\n/g, ' ')}`);
      lines.push('');
    }
  }

  if (Array.isArray(snapshot.monsters) && snapshot.monsters.length > 0) {
    lines.push('## 등장 몬스터');
    for (const m of snapshot.monsters) {
      const tags = Array.isArray(m.tags) && m.tags.length ? ` [${m.tags.join(', ')}]` : '';
      lines.push(`- **${m.name}** — HP ${m.hp}/${m.maxHp}, 장갑 ${m.armor}, 피해 ${m.damageDie}${tags}`);
    }
    lines.push('');
  }

  lines.push('## 세션 로그');
  const msgs = filterMessages(snapshot.messages, isGm, currentUid);
  if (msgs.length === 0) {
    lines.push('_기록된 로그가 없습니다._');
  } else {
    for (const m of msgs) {
      const timeStr = formatTime(m.createdAt);
      const prefix = `${timeStr ? `[${timeStr}] ` : ''}${m.isSecret ? '[🔒GM비밀] ' : ''}**${m.senderName || '시스템'}**`;
      if (m.type === 'roll' || m.type === 'move') {
        const title = m.payload?.moveName || m.payload?.label || '주사위';
        const outcome = m.payload?.dwOutcome?.tier ? ` — ${outcomeKorean(m.payload.dwOutcome.tier)}` : '';
        lines.push(`- ${prefix} (${title}): \`${m.payload?.breakdown || m.text || ''}\`${outcome}`);
        if (m.payload?.outcomeText) {
          lines.push(`  > ${m.payload.outcomeText}`);
        }
      } else if (m.type === 'damage') {
        lines.push(`- ${prefix} [전투]: ${m.text || ''}`);
      } else {
        lines.push(`- ${prefix}: ${m.text || ''}`);
      }
    }
  }

  return lines.join('\n');
}

export function buildSessionText(snapshot, isGm = false, currentUid = null) {
  const s = snapshot.session || {};
  const lines = [];
  lines.push(`=== ${s.title || 'TRPG 세션 기록'} (${s.code || s.id || '-'}) ===`);
  lines.push(`내보내기: ${new Date().toLocaleString('ko-KR')}`);
  lines.push('');
  const msgs = filterMessages(snapshot.messages, isGm, currentUid);
  for (const m of msgs) {
    const timeStr = formatTime(m.createdAt);
    const sec = m.isSecret ? '[GM비밀] ' : '';
    const who = m.senderName || '시스템';
    if (m.type === 'roll' || m.type === 'move') {
      const title = m.payload?.moveName || m.payload?.label || '주사위';
      const outcome = m.payload?.dwOutcome?.tier ? ` [${outcomeKorean(m.payload.dwOutcome.tier)}]` : '';
      lines.push(`${timeStr ? `[${timeStr}] ` : ''}${sec}${who} (${title}): ${m.payload?.breakdown || m.text || ''}${outcome}`);
      if (m.payload?.outcomeText) lines.push(`    -> ${m.payload.outcomeText}`);
    } else {
      lines.push(`${timeStr ? `[${timeStr}] ` : ''}${sec}${who}: ${m.text || ''}`);
    }
  }
  return lines.join('\n');
}

export function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
