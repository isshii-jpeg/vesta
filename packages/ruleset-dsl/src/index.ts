// MatchUp - ターゲティング DSL (最小実装)
//
// Dynamic Mode で AdSelector が使う条件評価エンジン。
// Phase 1 では「常に true」のみ動作確認できるレベル。
// Phase 4 で Audience 条件 (age, gender, attention) を本実装する。
//
// このパッケージは TS で書き、将来 Kotlin Player 用にも仕様レベルで移植する。

import type { AggregatedContext } from '@matchup/shared-types';

export type Rule =
  | { type: 'always' }
  | { type: 'never' }
  | { type: 'and'; rules: Rule[] }
  | { type: 'or'; rules: Rule[] }
  | { type: 'not'; rule: Rule }
  | { type: 'time_between'; fromHour: number; toHour: number }
  | { type: 'day_of_week'; days: number[] }
  // Phase 4 から有効
  | { type: 'age_in'; buckets: string[] }
  | { type: 'gender_is'; gender: 'MALE' | 'FEMALE' }
  | { type: 'attention_at_least'; seconds: number };

export function evaluate(rule: Rule, ctx: AggregatedContext): boolean {
  switch (rule.type) {
    case 'always':
      return true;
    case 'never':
      return false;
    case 'and':
      return rule.rules.every((r) => evaluate(r, ctx));
    case 'or':
      return rule.rules.some((r) => evaluate(r, ctx));
    case 'not':
      return !evaluate(rule.rule, ctx);
    case 'time_between': {
      const h = ctx.time?.hour;
      if (h === undefined) return false;
      return rule.fromHour <= rule.toHour
        ? h >= rule.fromHour && h < rule.toHour
        : h >= rule.fromHour || h < rule.toHour;
    }
    case 'day_of_week': {
      const d = ctx.time?.dayOfWeek;
      return d !== undefined && rule.days.includes(d);
    }
    case 'age_in':
      return (
        !!ctx.audience?.estimatedAgeBucket &&
        rule.buckets.includes(ctx.audience.estimatedAgeBucket)
      );
    case 'gender_is':
      return ctx.audience?.estimatedGender === rule.gender;
    case 'attention_at_least':
      return (ctx.audience?.attentionSeconds ?? 0) >= rule.seconds;
  }
}
