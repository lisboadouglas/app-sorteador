import { Link } from 'react-router';
import { PageHeading } from '../components/ui';

const CONTACT_EMAIL = (import.meta.env.VITE_CONTACT_EMAIL as string | undefined)?.trim();

export function Privacy() {
  return (
    <article className="card prose">
      <PageHeading title="Política de privacidade">Política de privacidade</PageHeading>
      <p>
        <small>Última atualização: 12/12/2026</small>
      </p>
      <p>
        O Sorteador organiza amigos ocultos. Esta página explica, de forma direta, quais dados tratamos, para quê e por quanto tempo,
        conforme a Lei Geral de Proteção de Dados (LGPD, Lei 13.709/2018).
      </p>

      <h2>Quais dados coletamos</h2>
      <ul>
        <li>
          <strong>Organizadores:</strong> e-mail e senha. A senha é guardada apenas como hash (argon2id), nunca em texto.
        </li>
        <li>
          <strong>Participantes:</strong> nome, e-mail e PIN de 4 dígitos (também guardado só como hash). Não há conta nem senha.
        </li>
        <li>
          <strong>Lista de presentes:</strong> ideias em texto, links e fotos opcionais. As fotos são reencodadas e os metadados (como
          localização da câmera) são removidos.
        </li>
        <li>
          <strong>Evento e sorteio:</strong> nome, data, valor sugerido, descrição, restrições entre participantes e o resultado do sorteio.
        </li>
        <li>
          <strong>Dados técnicos:</strong> endereço IP, data e rota acessada, usados para limitar abusos e investigar falhas. Os endereços de
          consulta (query strings), cookies e cabeçalhos de autorização não são registrados nos logs.
        </li>
      </ul>

      <h2>Para que usamos</h2>
      <ul>
        <li>Criar e operar o evento, realizar o sorteio e mostrar a cada participante apenas o resultado dele.</li>
        <li>
          Enviar e-mails do serviço: confirmação de cadastro, redefinição de senha ou PIN, aviso de sorteio realizado ou refeito e aviso de
          bloqueio temporário de acesso. Não enviamos propaganda.
        </li>
        <li>Proteger o serviço contra fraude, abuso e acesso indevido.</li>
      </ul>
      <p>As bases legais são a execução do serviço que você pediu e o legítimo interesse na segurança do serviço.</p>

      <h2>Cookies</h2>
      <p>
        Usamos apenas cookies essenciais de sessão (<code>org_session</code> e <code>part_session</code>), assinados, que não podem ser lidos
        por scripts e duram até 14 dias ou até você sair. Não usamos cookies de publicidade, análise ou rastreamento de terceiros.
      </p>

      <h2>Com quem compartilhamos</h2>
      <p>
        Não vendemos nem cedemos seus dados. Os e-mails são enviados pelo servidor de e-mail da operação do serviço. Os dados ficam em um
        servidor sob controle de quem opera o Sorteador, sem uso de serviços de análise ou publicidade.
      </p>

      <h2>Por quanto tempo guardamos</h2>
      <p>
        Todos os dados de um evento (participantes, e-mails, ideias, fotos e sorteio) são apagados automaticamente <strong>30 dias após a data
        do evento</strong>. Links e códigos de confirmação ou redefinição expiram em pouco tempo e são limpos periodicamente. O organizador
        pode remover participantes a qualquer momento.
      </p>

      <h2>Privacidade do sorteio e seus limites</h2>
      <p>
        O painel do organizador não mostra quem tirou quem, e nenhum participante vê o resultado de outro pela interface. Porém, o resultado
        não é criptografado contra quem administra o servidor: quem tem acesso técnico ao banco de dados poderia lê-lo. Tratamos esse acesso
        como restrito e confidencial.
      </p>

      <h2>Seus direitos</h2>
      <p>
        Você pode pedir confirmação do tratamento, acesso, correção, anonimização, eliminação dos seus dados, informações sobre
        compartilhamento e revogação de consentimento (art. 18 da LGPD).{' '}
        {CONTACT_EMAIL ? (
          <>
            Escreva para <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
          </>
        ) : (
          <>Fale com o organizador do seu evento ou com quem opera este site.</>
        )}{' '}
        Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).
      </p>

      <h2>Crianças e adolescentes</h2>
      <p>O serviço não é destinado a menores de 13 anos. Responsáveis podem pedir a exclusão de dados de menores a qualquer momento.</p>

      <h2>Mudanças nesta política</h2>
      <p>Se algo mudar, atualizaremos esta página e a data acima.</p>

      <p>
        <Link className="btn btn-secondary" to="/">
          Voltar ao início
        </Link>
      </p>
    </article>
  );
}
