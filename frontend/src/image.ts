// 사진 줄이기: 서버로 보내기 전에 옷 사진을 1024×1024px 정사각형 JPEG로 만든다.
// 폰 카메라 사진은 한 장에 3~10MB(4000px 안팎)라 그대로 보내면 업로드가 느리고 데이터를 많이 쓴다.
// 옷 종류·색 분석에는 1024px이면 충분해서, 올리기 전에 브라우저에서 미리 줄인다.
// 가로·세로를 모두 1024px로 맞추려고, 사진 전체를 비율 그대로 정사각형 안에 넣고 남는 곳은 흰 여백으로 채운다.
// 자르지 않는 이유: 코트 밑단이나 소매 끝이 잘리면 옷 종류 분석이 틀릴 수 있어서다.
// 다시 그려서 저장하므로 사진에 붙은 위치(GPS)·기기 정보(EXIF)도 함께 빠진다.
// 프로필 사진(My.tsx)도 같은 함수로 줄인다. 이때는 256px이고, 동그라미에 맞게 여백 대신 가운데를 잘라 낸다(fit = 'cover').
// OOTD 사진(오늘 코디 올리기·글 수정)은 정사각형으로 만들지 않고 비율 그대로 긴 변만 POST_SIDE로 줄인다(fit = 'keep', 12/4).
//   원본(최대 10MB)을 그대로 보내면 데이터가 많이 들고, 프론트 nginx 기본 요청 제한(1MB)에 걸릴 수 있었다 (#227 리뷰 9번)

/** 만들 사진의 가로·세로 길이(px). 서버와 정한 값이 바뀌면 여기만 고친다 */
export const MAX_SIDE = 1024
/** JPEG 품질 (0~1). 0.85는 눈으로 차이가 거의 없으면서 용량이 크게 주는 값 */
export const JPEG_QUALITY = 0.85
/** 프로필 사진의 가로·세로 길이(px). 화면에는 56px 동그라미로 보여서, 선명한 화면(3배)에서도 충분한 값 */
export const PROFILE_SIDE = 256
/** OOTD 사진의 긴 변 길이(px). 글 보기에서 화면 폭(약 390px)의 3배 선명도로도 충분하고, 보통 1MB 안쪽이 된다 */
export const POST_SIDE = 1280

/** 정사각형에 맞추는 방법.
 *  - 'contain'(기본, 옷 사진): 자르지 않고 전체를 넣고 남는 곳은 흰 여백
 *  - 'cover'(프로필 사진): 정사각형을 꽉 채우고 넘치는 가장자리는 가운데 기준으로 잘라 냄. 동그라미 안에 흰 띠가 생기지 않게
 *  - 'keep'(OOTD 사진): 정사각형으로 만들지 않고 비율 그대로 긴 변만 maxSide로 줄임. 이미 작으면 키우지 않음 */
export type Fit = 'contain' | 'cover' | 'keep'

/**
 * 사진을 읽어 그릴 수 있는 형태로 연다.
 * createImageBitmap이 빠르고 메모리를 덜 쓰지만, 일부 브라우저(오래된 Safari 등)에서 실패할 수 있어 <img>로 한 번 더 시도한다.
 * 둘 다 사진 회전 정보(EXIF)를 반영해서 세로로 찍은 사진이 눕지 않는다.
 * 결과: 그리기용 원본과 그 가로·세로, 다 쓰고 부를 정리 함수
 */
async function decode(file: Blob): Promise<{ src: CanvasImageSource; w: number; h: number; done: () => void }> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    return { src: bmp, w: bmp.width, h: bmp.height, done: () => bmp.close() }
  } catch {
    const url = URL.createObjectURL(file)
    try {
      const im = new Image()
      im.src = url
      await im.decode()
      return { src: im, w: im.naturalWidth, h: im.naturalHeight, done: () => URL.revokeObjectURL(url) }
    } catch (e) {
      URL.revokeObjectURL(url)
      throw e
    }
  }
}

/**
 * 사진 한 장을 maxSide×maxSide px 정사각형 JPEG로 만든다.
 * - 사진은 비율을 지킨 채 긴 변이 maxSide가 되게 맞추고 가운데에 둔다. 짧은 변 쪽 남는 곳은 흰 여백이다
 *   (예: 4000×3000 → 1024×768로 줄여 위아래에 128px씩 흰 여백)
 * - maxSide보다 작은 사진은 키워서 맞춘다. 사진마다 옷이 차지하는 크기가 비슷해야 분석이 고르게 되기 때문이다
 * - 입력: 앨범에서 고른 파일이나 카메라로 찍은 Blob
 * - 결과: 1024×1024 JPEG Blob (서버로 보낼 것)
 * - fit을 'cover'로 주면 여백 대신 짧은 변이 maxSide가 되게 맞추고 넘치는 가장자리를 가운데 기준으로 자른다
 *   (예: 4000×3000 → 341×256으로 줄여 좌우를 42px씩 잘라 256×256. 프로필 사진에 씀)
 * - 브라우저가 열 수 없는 형식이면(예: 데스크톱 Chrome의 HEIC) 원본을 그대로 돌려준다.
 *   옷 등록 흐름이 멈추지 않게 하려는 것이고, 이 경우 화면에도 사진이 안 보일 수 있다
 */
export async function resizeImage(file: Blob, maxSide = MAX_SIDE, quality = JPEG_QUALITY, fit: Fit = 'contain'): Promise<Blob> {
  let img: Awaited<ReturnType<typeof decode>>
  try { img = await decode(file) } catch { return file }
  try {
    // contain: 긴 변이 정사각형에 꼭 맞는 배율 / cover: 짧은 변이 꼭 맞는 배율(긴 변은 넘쳐서 잘림)
    const keep = fit === 'keep'
    // keep은 키우지 않는다(이미 작은 사진은 그대로 크기)
    const scale = keep ? Math.min(1, maxSide / Math.max(img.w, img.h)) : maxSide / (fit === 'cover' ? Math.min(img.w, img.h) : Math.max(img.w, img.h))
    const w = Math.max(1, Math.round(img.w * scale)), h = Math.max(1, Math.round(img.h * scale))
    // 캔버스: keep은 사진 크기 그대로, 나머지는 정사각형
    const cw = keep ? w : maxSide, ch = keep ? h : maxSide
    const c = document.createElement('canvas'); c.width = cw; c.height = ch
    const ctx = c.getContext('2d')
    if (!ctx) return file
    // 흰 바탕을 먼저 깐다: 짧은 변 쪽 여백이 되고, 투명한 PNG가 JPEG로 저장될 때 배경이 검게 되는 것도 막는다
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch)
    ctx.imageSmoothingQuality = 'high' // 크게 줄일 때 계단 현상을 줄임
    // 가운데에 둠. cover에서는 (maxSide - w)가 음수라서 넘치는 부분이 캔버스 밖으로 나가 양쪽이 똑같이 잘린다. keep은 꼭 맞아서 (0, 0)
    ctx.drawImage(img.src, Math.round((cw - w) / 2), Math.round((ch - h) / 2), w, h)
    const out = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', quality))
    return out ?? file // 저장에 실패하면(메모리 부족 등) 원본으로
  } finally {
    img.done()
  }
}

/** OOTD 사진을 올리기 전에 줄인다: 비율 그대로 긴 변 POST_SIDE의 JPEG 파일로 (오늘 코디 올리기·글 수정이 같이 쓴다, 12/4).
 *  줄이지 못하면(디코딩 실패, 그리는 중 예외 등) 원본 파일을 그대로 돌려준다. 그때 5MB가 넘으면 api/ootd.ts가 보내기 전에 막는다 */
export async function shrinkPostPhoto(file: File): Promise<File> {
  // 그리는 중 예외(drawImage 등)가 나도 올리기가 조용히 멈추지 않게 원본으로 보낸다 (#227 재리뷰 5번)
  try {
    const small = await resizeImage(file, POST_SIDE, JPEG_QUALITY, 'keep')
    return small === file ? file : new File([small], 'ootd.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  }
}
