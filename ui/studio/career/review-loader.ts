import type { MatchReview } from '@engine/review';

interface Task {
  file: string;
  stamp: string;
}
interface Selection extends Task {
  show: (review?: MatchReview) => void;
}

/** 只调度当前复盘页的读取，不干预攻略、历史和视频对共享 Worker 的请求。 */
export class ReviewLoader {
  private readonly read: (file: string) => Promise<MatchReview>;
  private readonly recent = new Map<string, { stamp: string; review: MatchReview }>();
  private target?: Selection;
  /** 可能会点开的下一局，空闲时先读好 */
  private likely?: Task;
  private busy = false;

  constructor(read: (file: string) => Promise<MatchReview>) {
    this.read = read;
  }

  clearSelection() {
    this.target = undefined;
  }

  select(file: string, stamp: string, show: Selection['show']) {
    const hit = this.recent.get(file);
    this.recent.delete(file);
    if (hit && hit.stamp === stamp) {
      this.recent.set(file, hit);
      this.clearSelection();
      show(hit.review);
      return;
    }
    this.target = { file, stamp, show };
    this.likely = undefined;
    if (!this.busy) void this.load(this.target);
  }

  /** 提前读一局，点开时直接显示。只记最近一次，也不与用户正在等的那一局争用 Worker。 */
  prefetch(file: string, stamp: string) {
    this.likely = { file, stamp };
    this.advance();
  }

  private advance() {
    if (this.busy) return;
    const { target, likely } = this;
    this.likely = undefined;
    if (target) void this.load(target);
    else if (likely && this.recent.get(likely.file)?.stamp !== likely.stamp) void this.load(likely);
  }

  private async load({ file, stamp }: Task) {
    this.busy = true;
    let review: MatchReview | undefined;
    try {
      review = await this.read(file);
      // 在渲染进程保留最近六局，来回切换无需等待 Worker 或重复 IPC 整份详情。
      this.recent.delete(file);
      this.recent.set(file, { stamp, review });
      if (this.recent.size > 6) this.recent.delete(this.recent.keys().next().value!);
    } catch {
      // 只向仍在等这一版本的页面报告失败，失败结果不缓存。
    }
    this.busy = false;
    const next = this.target;
    if (next?.file === file && next.stamp === stamp) {
      this.clearSelection();
      next.show(review);
    }
    this.advance();
  }
}
