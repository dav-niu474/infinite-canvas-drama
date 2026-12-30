/** 品牌锁定组合：故事卡片 logo（public/logo.png）+ duanjuai 字标。顶栏与登录/注册页共用。 */
export function Brand({ large = false }: { large?: boolean }) {
  return (
    <div className={`brand-lockup${large ? " large" : ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="brand-logo" src="/logo.png" alt="duanjuai logo" width={512} height={512} draggable={false} />
      <span className="brand-wordmark">duanju<em>ai</em></span>
    </div>
  );
}
