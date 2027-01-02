import React from 'react';

export type MayaExpression =
  | 'greeting'    // friendly smile — default/opening
  | 'thinking'    // looking up, processing
  | 'explaining'  // attentive, professional
  | 'excited'     // big smile, enthusiastic (enrollment, booking)
  | 'empathetic'; // warm, understanding

interface MayaAvatarProps {
  expression?: MayaExpression;
  size?: number;
}

/**
 * Professional photo avatar for Maya — circular crop of real headshot.
 * Expression prop kept for API compatibility but avatar is static photo.
 */
const MayaAvatar: React.FC<MayaAvatarProps> = ({ expression = 'greeting', size = 32 }) => {
  return (
    <img
      src="/maya-avatar.png"
      alt="Maya"
      width={size}
      height={size}
      // Explicit size in the style too, not only the attributes: the app's global
      // `img { height: auto }` beats the height attribute, and the photo is not square
      // (676 x 750), so on load the 60 px launcher image grew to 66.6 px and shifted
      // up 3.3 px, a layout shift on every public page (WS1.5). object-fit crops it.
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        flexShrink: 0,
        objectFit: 'cover',
      }}
    />
  );
};

export default MayaAvatar;
