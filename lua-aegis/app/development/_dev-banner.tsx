'use client'

import { ShieldCheck } from '@solar-icons/react'

/**
 * @description fixed top-center confidential banner for the /development route group.
 *   isolated as a client component because @solar-icons/react uses createContext under the hood.
 * @returns the dev-area banner JSX
 */
export function DevBanner() {

  return (
    <header className="fixed top-4 left-1/2 -translate-x-1/2 z-30 pointer-events-none select-none">
      <div className="pointer-events-auto flex items-center gap-3 rounded-2xl bg-linear-to-b from-[#202020] to-[#191919] px-4 py-2.5 max-w-[480px] shadow-[0_1px_0.5px_#ffffff1a_inset,0_1px_2px_#ffffff35_inset,0_10px_10px_-9px_#00000070,0_20px_20px_-14px_#00000060,0_0px_6px_0px_#00000060]">

        {/* - small shield badge — visually anchors the "confidential" intent on the left - */}
        <div className="flex size-7 items-center justify-center rounded-lg bg-rose-500/15 ring-1 ring-rose-400/40 shadow-[0_0.5px_0_#ffffff40,0_2px_4px_#00000080_inset] shrink-0">
          <ShieldCheck size={14} color="rgb(253 164 175)" weight="Bold" />
        </div>

        <div className="leading-tight flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[12px] font-medium text-white/95 tracking-tight">Synced Code Developer Area </span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 ring-rose-400/40 bg-rose-500/15 text-rose-200">!! README !!</span>
          </div>
          <div className="text-[10px] text-white/55 mt-0.5 leading-snug">
            이 페이지에 표시된 모든 내용(다이어그램, 노드, 엣지, 내부 식별자, 코드 경로, 팀 구성원 정보)은 Synced Code의 기밀 자산입니다.
            {' '}외부 공유, 스크린샷 유출, 또는 비인가 제3자와의 공유는 엄격히 금지되며 사내 보안 정책 위반에 해당합니다..
          </div>
        </div>

      </div>
    </header>
  )

}
