export type VenueKind = 'aquarius-cp' | 'aquarius-stable' | 'aquarius-concentrated' | 'soroswap'

export type Feed = 'fx' | 'cex'

/** Where a token's USD price comes from. `null` means no source, so no fair price either. */
export type UsdSource = { feed: Feed; symbol: string } | { fixedUsd: number; note: string } | null

export interface Token {
  code: string
  /** Classic issuer; `null` for native XLM. */
  issuer: string | null
  contract: string
  decimals: number
  homeDomain: string | null
  usd: UsdSource
}

export const REFLECTOR_FX = 'CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC'
export const REFLECTOR_CEX = 'CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN'
export const SOROSWAP_FACTORY = 'CA4HEQTL2WPEUYKYKCDOHCDNIV4QHNJ7EL4J4NQ6VADP7SYHVRYZ7AW2'

export const FEED_CONTRACTS: Record<Feed, string> = { fx: REFLECTOR_FX, cex: REFLECTOR_CEX }

export const TOKENS = {
  NGNC: {
    code: 'NGNC',
    issuer: 'GASBV6W7GGED66MXEVC7YZHTWWYMSVYEY35USF2HJZBLABLYIFQGXZY6',
    contract: 'CBYFV4W2LTMXYZ3XWFX5BK2BY255DU2DSXNAE4FJ5A5VYUWGIBJDOIGG',
    decimals: 7,
    homeDomain: 'ngnc.online',
    usd: { feed: 'fx', symbol: 'NGN' },
  },
  USDC: {
    code: 'USDC',
    issuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
    contract: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
    decimals: 7,
    homeDomain: 'circle.com',
    usd: { feed: 'cex', symbol: 'USDC' },
  },
  EURC: {
    code: 'EURC',
    issuer: 'GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2',
    contract: 'CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV',
    decimals: 7,
    homeDomain: 'circle.com',
    usd: { feed: 'fx', symbol: 'EUR' },
  },
  MYKOBO_EURC: {
    code: 'EURC',
    issuer: 'GAQRF3UGHBT6JYQZ7YSUYCIYWAF4T2SAA5237Q5LIQYJOHHFAWDXZ7NM',
    contract: 'CBVDRT5474OBUEXF5MJB3UGQ5CG7CKGCAH5M4RV5NBCDJUBZ5OXHJLOU',
    decimals: 7,
    homeDomain: 'mykobo.co',
    usd: { feed: 'fx', symbol: 'EUR' },
  },
  GBPC: {
    code: 'GBPC',
    issuer: 'GDXF6SYWIQOKOZ7BACXHBFBLQZEIH25KOTTLWQK35GO3JKRNIFHHGBPC',
    contract: 'CCHBWUYVW4QAXQ2KVKSCXT37SWLQOCTAYG2QRQDMLAZXVJJPUO2ZAGXS',
    decimals: 7,
    homeDomain: 'mirrasets.com',
    usd: { feed: 'fx', symbol: 'GBP' },
  },
  SUSD: {
    code: 'sUSD',
    issuer: 'GCHW7CWI7GMIYQYFXMFJNJX5645XGWIINIAEQK3SABQO6CAYL5T7JYIH',
    contract: 'CDFZUVS5YNLXU7VENKOUDEOHCJGKQNVUBWD7KMN6E7ZROKPYPFLRUJFG',
    decimals: 7,
    homeDomain: 'synt.tech',
    usd: { fixedUsd: 1, note: 'no Reflector feed; valued at 1 USD' },
  },
  XLM: {
    code: 'XLM',
    issuer: null,
    contract: 'CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA',
    decimals: 7,
    homeDomain: null,
    usd: { feed: 'cex', symbol: 'XLM' },
  },
  AQUA: {
    code: 'AQUA',
    issuer: 'GBNZILSTVQZ4R7IKQDGHYGY2QXL5QOFJYQMXPKWRRM5PAV7Y4M67AQUA',
    contract: 'CAUIKL3IYGMERDRUN6YSCLWVAKIFG5Q4YJHUKM4S4NJZQIA3BAS6OJPK',
    decimals: 7,
    homeDomain: 'aqua.network',
    usd: null,
  },
} as const satisfies Record<string, Token>

export type TokenKey = keyof typeof TOKENS

export interface Venue {
  id: string
  label: string
  kind: VenueKind
  contract: string
  /** The local-currency coin whose peg the row measures. */
  coin: TokenKey
  quote: TokenKey
  /** A second Reflector price for the coin, used to report the gap between sources. */
  cross?: { feed: Feed; symbol: string }
}

export const isConstantProduct = (kind: VenueKind): boolean =>
  kind === 'aquarius-cp' || kind === 'soroswap'

const CIRCLE_EURC_CROSS = { feed: 'cex', symbol: 'EURC' } as const

export const VENUES: readonly Venue[] = [
  {
    id: 'aqua-ngnc-usdc',
    label: 'Aquarius NGNC/USDC',
    kind: 'aquarius-cp',
    contract: 'CBTGLCDJ2DFOZF7C73ITBACMNX2MFCT3ETJALUSYFACKQBTKIOLXXUQK',
    coin: 'NGNC',
    quote: 'USDC',
  },
  {
    id: 'aqua-xlm-ngnc',
    label: 'Aquarius XLM/NGNC',
    kind: 'aquarius-cp',
    contract: 'CA4EA5ARJZUSDDU2A6VHOEMFUYQOZQABIT7BCBS63BC64WDLB5GFT3RW',
    coin: 'NGNC',
    quote: 'XLM',
  },
  {
    id: 'aqua-aqua-ngnc',
    label: 'Aquarius AQUA/NGNC',
    kind: 'aquarius-cp',
    contract: 'CBPDULTUWWPFOOJAVJIIZIZH5PRSIEPWHYDW23RM72SSINADWYO6DJE5',
    coin: 'NGNC',
    quote: 'AQUA',
  },
  {
    id: 'aqua-usdc-eurc',
    label: 'Aquarius USDC/EURC',
    kind: 'aquarius-cp',
    contract: 'CB37QM6EHVBDDNK7MAVQESV7WPLKV6G36TR7MHAOYWPZXLPQUWSDOK4E',
    coin: 'EURC',
    quote: 'USDC',
    cross: CIRCLE_EURC_CROSS,
  },
  {
    id: 'aqua-usdc-eurc-conc',
    label: 'Aquarius USDC/EURC concentrated',
    kind: 'aquarius-concentrated',
    contract: 'CDTSE6RLRI7ZO25JSER6E4SQR4PHJJNONEGS5HDJ3Y6LAKECRZKYN5CA',
    coin: 'EURC',
    quote: 'USDC',
    cross: CIRCLE_EURC_CROSS,
  },
  {
    id: 'aqua-usdc-susd-eurc',
    label: 'Aquarius USDC/sUSD/EURC stable',
    kind: 'aquarius-stable',
    contract: 'CAJAQRYP5NQKLK6DJNTI4AVH3MXL3GYU7LYKT7JWMMRD7PFNF64RV6BM',
    coin: 'EURC',
    quote: 'USDC',
    cross: CIRCLE_EURC_CROSS,
  },
  {
    id: 'aqua-mykobo-eurc-susd',
    label: 'Aquarius Mykobo EURC/sUSD',
    kind: 'aquarius-cp',
    contract: 'CB7NBRNRMSZW576ABOBGCZCPC6RB6FCFNJTABLVI7FRTIBWFE3MKPBEK',
    coin: 'MYKOBO_EURC',
    quote: 'SUSD',
  },
  {
    id: 'aqua-gbpc-usdc',
    label: 'Aquarius GBPC/USDC',
    kind: 'aquarius-cp',
    contract: 'CB4FDVJZEL4KE4ZEY2BSQ5VTOXZDPV34ZT3YO2AMW7PPOTH5ONF2GXHD',
    coin: 'GBPC',
    quote: 'USDC',
  },
  {
    id: 'soroswap-usdc-eurc',
    label: 'Soroswap USDC/EURC',
    kind: 'soroswap',
    contract: 'CC7CDFY2VGDODJ7WPO3JIK2MXLOAXL4LRQCC43UJDBAIJ4SVFO3HNPOC',
    coin: 'EURC',
    quote: 'USDC',
    cross: CIRCLE_EURC_CROSS,
  },
  {
    id: 'soroswap-ngnc-usdc',
    label: 'Soroswap NGNC/USDC',
    kind: 'soroswap',
    contract: 'CBLUZUK66IKB6MT6T65PJTAT5KTII3QUTXP2Y4JPP4HEM6RYGDJ24U4B',
    coin: 'NGNC',
    quote: 'USDC',
  },
  {
    id: 'soroswap-ngnc-xlm',
    label: 'Soroswap NGNC/XLM',
    kind: 'soroswap',
    contract: 'CDDEKHF7HRD3JSTIK2BQ4IHJQI64V3SO3HPR2DZBP3OBDBQBKOJNNQU7',
    coin: 'NGNC',
    quote: 'XLM',
  },
]

/** Reflector feeds whose ("REFLECTOR", "update") events carry every 5-minute price round. */
export const FEEDS: readonly { id: string; feed: Feed; contract: string }[] = [
  { id: 'reflector-fx', feed: 'fx', contract: REFLECTOR_FX },
  { id: 'reflector-cex', feed: 'cex', contract: REFLECTOR_CEX },
]

/** Soroswap pairs keep the whole 0.30% input fee in reserves. */
export const SOROSWAP_FEE_BPS = 30

export const venueById = (id: string): Venue | undefined => VENUES.find((v) => v.id === id)
