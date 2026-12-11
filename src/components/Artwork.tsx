import landscape from '../assets/atardecer.webp'
import sample from '../assets/muestra.svg'

export function Artwork() {
  return (
    <div aria-hidden="true" className="artwork relative isolate overflow-hidden">
      <img className="absolute inset-0 size-full object-cover" src={landscape} alt="" />
      <div className="viewfinder absolute flex aspect-square items-center justify-center">
        <svg className="absolute inset-0 size-full" viewBox="0 0 240 240" fill="none"
          stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <path d="M2 34V15Q2 2 15 2H34 M206 2H225Q238 2 238 15V34
                   M238 206V225Q238 238 225 238H206 M34 238H15Q2 238 2 225V206" />
        </svg>
        <img src={sample} alt="" className="size-[78%]" />
      </div>
    </div>
  )
}
